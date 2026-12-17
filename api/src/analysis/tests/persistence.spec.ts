import { RustParser } from '../parsers/rust/rust.parser.js';
import { GoParser } from '../parsers/go/go.parser.js';
import { NativeParser } from '../parsers/native/native.parser.js';
import { AnalysisReader } from '../http/analysis-reader.js';
import { JvmParser } from '../parsers/jvm/jvm.parser.js';
import { PythonParser } from '../parsers/python/python.parser.js';
import { readRoutes } from '../routes/read-routes.js';
import { GraphService } from '../graph/graph.service.js';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'node:crypto';
import { it, expect, describe, afterAll, beforeAll, vi } from 'vitest';
import { PrismaService } from '../../prisma/prisma.service.js';
import { GitHubService } from '../../github/github.service.js';
import { RepositoriesService } from '../../repositories/repositories.service.js';
import { AnalysisService } from '../analysis.service.js';
import { ParserRegistryService } from '../parsers/parser-registry.service.js';
import { TypeScriptParser } from '../parsers/typescript.parser.js';
import { SnapshotAnalysisService } from '../persistence/snapshot-analysis.service.js';

// Allow for several remote SQL transactions per integration test.
const dbTest = { timeout: 120_000 };
const hookTimeout = 60_000;
const url = process.env.TEST_DATABASE_URL;
describe.skipIf(!url)('PostgreSQL snapshot persistence', () => {
  const repositoryId = randomUUID();
  const shas = [randomUUID(), randomUUID(), randomUUID()];
  const sources = [
    "import {add} from './math'; export function run(){return add(1,2)}",
    'export function add(a:number,b:number){return a+b}',
    'const broken = ;',
  ];
  let db: PrismaService;
  let service: SnapshotAnalysisService;
  let analyzer: AnalysisService;
  let repos: RepositoriesService;
  beforeAll(async () => {
    const config = new ConfigService({ DATABASE_URL: url });
    db = new PrismaService(config);
    repos = new RepositoriesService(db, new GitHubService(config));
    const registry = new ParserRegistryService();
    registry.register(new TypeScriptParser());
    registry.register(new PythonParser());
    registry.register(new JvmParser());
    registry.register(new NativeParser());
    registry.register(new GoParser());
    registry.register(new RustParser());
    analyzer = new AnalysisService(registry);
    service = new SnapshotAnalysisService(db, repos, analyzer);
    await db.repository.create({
      data: {
        id: repositoryId,
        owner: 'spectra-test',
        name: repositoryId,
        url: 'https://example.invalid/' + repositoryId,
        githubId: BigInt('0x' + repositoryId.replaceAll('-', '').slice(0, 15)),
      },
    });
    await db.blobCache.createMany({
      data: shas.map((sha, i) => ({ sha, content: sources[i] })),
    });
  }, hookTimeout);
  afterAll(async () => {
    try {
      await db.repository.deleteMany({ where: { id: repositoryId } });
      await db.blobCache.deleteMany({ where: { sha: { in: shas } } });
    } finally {
      await db.$disconnect();
    }
  }, hookTimeout);
  async function snapshot(broken = false) {
    const row = await db.repositoryAnalysis.create({
      data: {
        repositoryId,
        commitSha: randomUUID(),
        files: {
          create: broken
            ? [{ path: 'broken.ts', sha: shas[2] }]
            : [
                { path: 'main.ts', sha: shas[0] },
                { path: 'math.ts', sha: shas[1] },
                { path: 'notes.md', sha: randomUUID() },
              ],
        },
      },
    });
    return row.id;
  }
  it(
    'saves real cross-file links, reuses cache and rebuilds without duplicates',
    dbTest,
    async () => {
      const id = await snapshot();
      const first = await service.run(repositoryId, id);
      expect(first).toMatchObject({
        cached: false,
        status: 'COMPLETED',
        summary: { parsed: 2, unsupported: 1 },
      });
      const edge = await db.codeRelationship.findFirstOrThrow({
        where: { analysisId: id, kind: 'CALLS' },
        include: { source: true, target: true },
      });
      expect(edge.source.name).toBe('run');
      expect(edge.target?.qualifiedName).toBe('math.ts.add');
      const file = await db.repositoryFile.findFirstOrThrow({
        where: { analysisId: id, path: 'main.ts' },
      });
      expect(file.astFacts).toMatchObject({ language: 'TYPESCRIPT' });
      const read = vi.spyOn(repos, 'getFile');
      const batch = vi.spyOn(repos, 'readAnalysisBatch');
      try {
        expect((await service.run(repositoryId, id)).cached).toBe(true);
        expect(read).not.toHaveBeenCalled();
        expect(batch).not.toHaveBeenCalled();
      } finally {
        read.mockRestore();
        batch.mockRestore();
      }
      const before = await db.codeSymbol.count({ where: { analysisId: id } });
      expect((await service.run(repositoryId, id, {}, true)).cached).toBe(
        false,
      );
      expect(await db.codeSymbol.count({ where: { analysisId: id } })).toBe(
        before,
      );
      expect(
        (await service.run(repositoryId, id, { externalPackages: ['react'] }))
          .cached,
      ).toBe(false);
    },
  );
  it(
    'rolls back bad foreign keys, marks failure and retries',
    dbTest,
    async () => {
      const id = await snapshot();
      await service.run(repositoryId, id);
      const old = await db.codeSymbol.findFirstOrThrow({
        where: { analysisId: id },
      });
      const original = analyzer.analyzeRepository.bind(analyzer);
      const spy = vi
        .spyOn(analyzer, 'analyzeRepository')
        .mockImplementationOnce(async (files) => {
          const result = await original(files);
          result.parsed[0].relationships[0].sourceId = randomUUID();
          return result;
        });
      try {
        await expect(
          service.run(repositoryId, id, {}, true),
        ).rejects.toMatchObject({
          code: 'P2010',
          meta: { driverAdapterError: { cause: { originalCode: '23503' } } },
        });
      } finally {
        spy.mockRestore();
      }
      expect(
        await db.codeSymbol.findUnique({ where: { id: old.id } }),
      ).toBeTruthy();
      expect(
        (await db.repositoryAnalysis.findUniqueOrThrow({ where: { id } }))
          .staticAnalysisStatus,
      ).toBe('FAILED');
      expect((await service.run(repositoryId, id)).status).toBe('COMPLETED');
    },
  );
  it('does not cache syntax errors as a complete graph', dbTest, async () => {
    const id = await snapshot(true);
    expect((await service.run(repositoryId, id)).status).toBe('PARTIAL');
    expect((await service.run(repositoryId, id)).cached).toBe(false);
  });
  it(
    'rejects the wrong repository and concurrent runs, recovers expired claims',
    dbTest,
    async () => {
      const id = await snapshot();
      await expect(service.run(randomUUID(), id)).rejects.toMatchObject({
        status: 404,
      });
      await db.repositoryAnalysis.update({
        where: { id },
        data: {
          staticAnalysisStatus: 'RUNNING',
          staticAnalysisStartedAt: new Date(),
        },
      });
      await expect(service.run(repositoryId, id)).rejects.toMatchObject({
        status: 409,
      });
      await db.repositoryAnalysis.update({
        where: { id },
        data: { staticAnalysisStartedAt: new Date(0) },
      });
      expect((await service.run(repositoryId, id)).status).toBe('COMPLETED');
    },
  );
  it(
    'reads only the requested snapshot and rejects unavailable graphs',
    dbTest,
    async () => {
      const graph = new GraphService(db);
      const id = await snapshot();
      await expect(
        graph.getGraph(repositoryId, id, 'calls'),
      ).rejects.toMatchObject({ status: 409 });
      await expect(
        graph.getGraph(randomUUID(), id, 'calls'),
      ).rejects.toMatchObject({ status: 404 });
      await service.run(repositoryId, id);
      const calls = await graph.getGraph(repositoryId, id, 'calls');
      const names = new Map(calls.nodes.map((n) => [n.id, n.qualifiedName]));
      expect(
        calls.edges.map((e) => [names.get(e.source), names.get(e.target)]),
      ).toEqual([['main.ts.run', 'math.ts.add']]);
      const files = await graph.getGraph(repositoryId, id, 'files');
      expect(files.edges).toMatchObject([{ kind: 'IMPORTS', count: 1 }]);
      await db.repositoryAnalysis.update({
        where: { id },
        data: { staticAnalysisStatus: 'FAILED' },
      });
      await expect(
        graph.getGraph(repositoryId, id, 'files'),
      ).rejects.toMatchObject({ status: 409 });
      const partial = await snapshot(true);
      await service.run(repositoryId, partial);
      expect(
        (await graph.getGraph(repositoryId, partial, 'files'))
          .staticAnalysisStatus,
      ).toBe('PARTIAL');
    },
  );
  it(
    'loads packages on cache miss and reports assets separately after persistence',
    dbTest,
    async () => {
      const id = await snapshot();
      const data = [
        ['package.json', '{"dependencies":{"react":"^19"}}'],
        [
          'more.ts',
          "import 'react'; import './style.css'; import './logo.png'; export default {a:1}",
        ],
      ];
      for (const [path, content] of data) {
        const sha = randomUUID();
        shas.push(sha);
        await db.blobCache.create({ data: { sha, content } });
        await db.repositoryFile.create({ data: { analysisId: id, path, sha } });
      }
      expect(await service.run(repositoryId, id)).toMatchObject({
        status: 'COMPLETED',
        summary: { assets: 2, defaultValues: 1 },
      });
      const graph = await new GraphService(db).getGraph(
        repositoryId,
        id,
        'files',
      );
      expect(graph.omittedInFullView).toEqual({
        external: 1,
        assets: 2,
        missing: 0,
        unresolved: 0,
      });
      expect(graph.edges).toHaveLength(1);
      expect((await service.run(repositoryId, id)).cached).toBe(true);
    },
  );
  it(
    'persists route facts and joins direct calls without duplicating graph edges',
    dbTest,
    async () => {
      const id = await snapshot();
      const sha = randomUUID();
      shas.push(sha);
      await db.blobCache.create({
        data: {
          sha,
          content:
            "import {Controller,Get} from '@nestjs/common'; import {run} from './main'; @Controller('test') class C{@Get(':id') find(){return run()}}",
        },
      });
      await db.repositoryFile.create({
        data: { analysisId: id, path: 'c.ts', sha },
      });
      await expect(readRoutes(db, repositoryId, id)).rejects.toThrow();
      expect(await service.run(repositoryId, id)).toMatchObject({
        summary: { routes: 1 },
      });
      const result = await readRoutes(db, repositoryId, id);
      expect(result.routes).toMatchObject([
        { path: '/test/:id', file: 'c.ts' },
      ]);
      expect(
        result.callsByHandler[result.routes[0].handlerId!][0].target
          ?.qualifiedName,
      ).toBe('main.ts.run');
      await expect(readRoutes(db, randomUUID(), id)).rejects.toThrow();
      expect((await service.run(repositoryId, id)).cached).toBe(true);
    },
  );
  it(
    'checks ownership before fetching, deduplicates SHAs and clears stale facts',
    dbTest,
    async () => {
      const sha = randomUUID(),
        binary = randomUUID();
      const github = new GitHubService(
        new ConfigService({ DATABASE_URL: url }),
      );
      const fetch = vi
        .spyOn(github, 'getText')
        .mockImplementation(async (_owner, _repo, key) =>
          key === binary ? null : 'export const a=1',
        );
      const loader = new RepositoriesService(db, github);
      const engine = new SnapshotAnalysisService(db, loader, analyzer);
      try {
        const snap = await db.repositoryAnalysis.create({
          data: {
            repositoryId,
            commitSha: randomUUID(),
            files: {
              create: [
                { path: 'a.ts', sha },
                { path: 'b.ts', sha },
                { path: 'c.ts', sha: binary },
                { path: 'old.md', sha: randomUUID(), astFacts: { old: true } },
              ],
            },
          },
          include: { files: true },
        });
        await expect(
          loader.readAnalysisBatch(randomUUID(), snap.id, snap.files, 5),
        ).rejects.toMatchObject({ status: 404 });
        await expect(
          loader.readAnalysisBatch(
            repositoryId,
            snap.id,
            [{ ...snap.files[0], sha: randomUUID() }],
            5,
          ),
        ).rejects.toMatchObject({ status: 404 });
        expect(fetch).not.toHaveBeenCalled();
        const first = await engine.run(repositoryId, snap.id);
        expect(first).toMatchObject({
          status: 'PARTIAL',
          summary: { parsed: 2, unreadable: 1 },
        });
        expect(fetch).toHaveBeenCalledTimes(2);
        const files = await db.repositoryFile.findMany({
          where: { analysisId: snap.id },
          orderBy: { path: 'asc' },
        });
        expect(files.map((f) => !!f.astFacts)).toEqual([
          true,
          true,
          false,
          false,
        ]);
        expect(files[2].skipReason).toBe('binary-or-invalid-utf8');
        await engine.run(repositoryId, snap.id, {}, true);
        expect(fetch).toHaveBeenCalledTimes(2);
      } finally {
        fetch.mockRestore();
        await db.blobCache.deleteMany({
          where: { sha: { in: [sha, binary] } },
        });
      }
    },
  );
  it(
    'persists Python links alongside TS and reuses the snapshot',
    dbTest,
    async () => {
      const id = await snapshot();
      const a = randomUUID(),
        b = randomUUID(),
        c = randomUUID();
      try {
        await db.blobCache.createMany({
          data: [
            {
              sha: a,
              content:
                'from helper import add\nfrom flask import Flask\napp=Flask(__name__)\n@app.get("/sum")\ndef run(): return add(1,2)',
            },
            { sha: c, content: 'Flask==3.0.0' },
            { sha: b, content: 'def add(x,y): return x+y' },
          ],
        });
        await db.repositoryFile.createMany({
          data: [
            { analysisId: id, path: 'requirements.txt', sha: c },
            { analysisId: id, path: 'main.py', sha: a },
            { analysisId: id, path: 'helper.py', sha: b },
          ],
        });
        expect((await service.run(repositoryId, id)).status).toBe('COMPLETED');
        expect((await readRoutes(db, repositoryId, id)).routes).toContainEqual(
          expect.objectContaining({ path: '/sum', framework: 'Flask' }),
        );
        expect(
          await db.codeRelationship.count({
            where: {
              analysisId: id,
              targetName: 'Flask',
              resolution: 'EXTERNAL',
            },
          }),
        ).toBeGreaterThan(0);
        const edge = await db.codeRelationship.findFirstOrThrow({
          where: {
            analysisId: id,
            kind: 'CALLS',
            source: { qualifiedName: 'main.py.run' },
          },
          include: { target: true },
        });
        expect(edge.target?.qualifiedName).toBe('helper.py.add');
        expect((await service.run(repositoryId, id)).cached).toBe(true);
      } finally {
        await db.blobCache.deleteMany({ where: { sha: { in: [a, b, c] } } });
      }
    },
  );
  it(
    'persists a Kotlin to Java call, reads the graph and reuses the result',
    dbTest,
    async () => {
      const a = randomUUID(),
        b = randomUUID();
      try {
        await db.blobCache.createMany({
          data: [
            {
              sha: a,
              content:
                'package app\nimport lib.MathBox\nfun run() = MathBox.add(2)\n',
            },
            {
              sha: b,
              content:
                'package lib; public class MathBox { public static int add(int x){return x+1;} }',
            },
          ],
        });
        const { id } = await db.repositoryAnalysis.create({
          data: {
            repositoryId,
            commitSha: randomUUID(),
            files: {
              create: [
                { path: 'Main.kt', sha: a },
                { path: 'MathBox.java', sha: b },
              ],
            },
          },
        });
        expect(await service.run(repositoryId, id)).toMatchObject({
          status: 'COMPLETED',
          summary: {
            parsed: 2,
            symbols: 5,
            relationships: 5,
            resolved: 5,
            unresolved: 0,
          },
        });
        const graph = await new GraphService(db).getGraph(
          repositoryId,
          id,
          'calls',
        );
        expect(graph.edges).toHaveLength(1);
        const names = new Map(graph.nodes.map((n) => [n.id, n.qualifiedName]));
        expect(names.get(graph.edges[0].source)).toBe('Main.kt.run');
        expect(names.get(graph.edges[0].target)).toBe(
          'MathBox.java.MathBox.add',
        );
        expect((await service.run(repositoryId, id)).cached).toBe(true);
      } finally {
        await db.blobCache.deleteMany({ where: { sha: { in: [a, b] } } });
      }
    },
  );
  it(
    'stores Spring routes, direct calls, manifest evidence and file edges',
    dbTest,
    async () => {
      const rows = [
        {
          path: 'build.gradle',
          content:
            "implementation 'org.springframework.boot:spring-boot-starter-web'",
        },
        {
          path: 'Books.java',
          content:
            'import org.springframework.web.bind.annotation.*; @RestController @RequestMapping("/books") class Books { @GetMapping("/{id}") int read(){return Query.find();} }',
        },
        {
          path: 'Query.java',
          content: 'class Query { static int find(){return 1;} }',
        },
      ].map((x) => ({ ...x, sha: randomUUID() }));
      try {
        await db.blobCache.createMany({
          data: rows.map(({ sha, content }) => ({ sha, content })),
        });
        const { id } = await db.repositoryAnalysis.create({
          data: {
            repositoryId,
            commitSha: randomUUID(),
            files: { create: rows.map(({ path, sha }) => ({ path, sha })) },
          },
        });
        expect(await service.run(repositoryId, id)).toMatchObject({
          status: 'COMPLETED',
          summary: {
            routes: 1,
            jvmModules: 1,
            jvmDependencies: 1,
            external: 1,
          },
        });
        const report = await readRoutes(db, repositoryId, id);
        expect(report.routes[0]).toMatchObject({
          method: 'GET',
          path: '/books/{id}',
          framework: 'Spring Boot',
        });
        expect(
          report.callsByHandler[report.routes[0].handlerId!][0].target
            ?.qualifiedName,
        ).toBe('Query.java.Query.find');
        expect(
          (await new GraphService(db).getGraph(repositoryId, id, 'files'))
            .edges,
        ).toHaveLength(1);
        expect((await service.run(repositoryId, id)).cached).toBe(true);
      } finally {
        await db.blobCache.deleteMany({
          where: { sha: { in: rows.map((x) => x.sha) } },
        });
      }
    },
  );
  it(
    'returns JVM report groups and filters stored evidence by role and resolution',
    dbTest,
    async () => {
      const rows = [
        {
          path: 'build.gradle.kts',
          content:
            'dependencies { testImplementation("org.springframework.boot:spring-boot-starter-webmvc-test") }\n',
        },
        {
          path: 'src/test/java/Example.java',
          content: 'import org.junit.jupiter.api.Test; class Example {}',
        },
        {
          path: 'src/main/java/App.java',
          content: 'class App {void run(){unmapped();}}',
        },
      ].map((r) => ({ ...r, sha: randomUUID() }));
      try {
        await db.blobCache.createMany({
          data: rows.map(({ sha, content }) => ({ sha, content })),
        });
        const { id } = await db.repositoryAnalysis.create({
          data: {
            repositoryId,
            commitSha: randomUUID(),
            files: { create: rows.map(({ path, sha }) => ({ path, sha })) },
          },
        });
        const reader = new AnalysisReader(db, new GraphService(db));
        expect(await service.run(repositoryId, id)).toMatchObject({
          status: 'COMPLETED',
          summary: {
            jvm: {
              application: { unresolved: 1 },
              testing: { external: 1 },
              configuration: { external: 2 },
            },
          },
        });
        const edges = await reader.edges(repositoryId, id, {
          limit: 25,
          jvmRole: 'testing',
          resolution: 'EXTERNAL',
        });
        expect(edges.items).toHaveLength(1);
        expect(edges.items[0]).toMatchObject({
          targetName: 'org.junit.jupiter.api.Test',
          jvmRule: 'JUNIT_TEST_DEPENDENCY',
          jvmRole: 'testing',
        });
        expect((await service.run(repositoryId, id)).cached).toBe(true);
      } finally {
        await db.blobCache.deleteMany({
          where: { sha: { in: rows.map((r) => r.sha) } },
        });
      }
    },
  );
  it(
    'persists native includes and a C++ call to a C implementation',
    dbTest,
    async () => {
      const rows = [
        { path: 'sum.h', content: 'int sum(int a,int b);' },
        {
          path: 'sum.c',
          content: '#include "sum.h"\nint sum(int a,int b){return a+b;}',
        },
        {
          path: 'main.cpp',
          content:
            'extern "C" {\n#include "sum.h"\n}\nint main(){return sum(1,2);}',
        },
      ].map((row) => ({ ...row, sha: randomUUID() }));
      try {
        await db.blobCache.createMany({
          data: rows.map(({ sha, content }) => ({ sha, content })),
        });
        const { id } = await db.repositoryAnalysis.create({
          data: {
            repositoryId,
            commitSha: randomUUID(),
            files: { create: rows.map(({ path, sha }) => ({ path, sha })) },
          },
        });
        expect(await service.run(repositoryId, id)).toMatchObject({
          status: 'COMPLETED',
          summary: { parsed: 3, unresolved: 0 },
        });
        const graph = await new GraphService(db).getGraph(
          repositoryId,
          id,
          'calls',
        );
        expect(graph.edges).toHaveLength(1);
        expect(
          graph.nodes.find((n) => n.id === graph.edges[0].target)
            ?.qualifiedName,
        ).toBe('sum.c.sum');
        expect((await service.run(repositoryId, id)).cached).toBe(true);
      } finally {
        await db.blobCache.deleteMany({
          where: { sha: { in: rows.map((r) => r.sha) } },
        });
      }
    },
  );
  it(
    'persists Go modules, Gin routes and cross-package handler calls',
    dbTest,
    async () => {
      const rows = [
        {
          path: 'go.mod',
          content:
            'module example.org/demo\nrequire github.com/gin-gonic/gin v1.9.1\n',
        },
        {
          path: 'main.go',
          content:
            'package main\nimport ("github.com/gin-gonic/gin";"example.org/demo/api")\nfunc main(){r:=gin.New();r.GET("/items",api.List)}\n',
        },
        {
          path: 'api/list.go',
          content: 'package api\nfunc List(){load()}\nfunc load(){}\n',
        },
      ].map((row) => ({ ...row, sha: randomUUID() }));
      try {
        await db.blobCache.createMany({
          data: rows.map(({ sha, content }) => ({ sha, content })),
        });
        const { id } = await db.repositoryAnalysis.create({
          data: {
            repositoryId,
            commitSha: randomUUID(),
            files: { create: rows.map(({ path, sha }) => ({ path, sha })) },
          },
        });
        expect(await service.run(repositoryId, id)).toMatchObject({
          status: 'COMPLETED',
          summary: { parsed: 2, goModules: 1, goDependencies: 1, routes: 1 },
        });
        const report = await readRoutes(db, repositoryId, id);
        expect(report.routes[0]).toMatchObject({
          path: '/items',
          handlerId: expect.any(String),
          framework: 'Gin',
        });
        expect(
          await db.codeRelationship.count({
            where: {
              analysisId: id,
              kind: 'CALLS',
              targetName: 'load',
              resolution: 'RESOLVED',
            },
          }),
        ).toBe(1);
        expect((await service.run(repositoryId, id)).cached).toBe(true);
      } finally {
        await db.blobCache.deleteMany({
          where: { sha: { in: rows.map((r) => r.sha) } },
        });
      }
    },
  );
  it(
    'persists Rust Cargo facts, Axum handler links and cache',
    dbTest,
    async () => {
      const rows = [
        {
          path: 'Cargo.toml',
          content:
            '[package]\nname="demo"\nversion="0.1.0"\n[dependencies]\naxum="0.8"',
        },
        {
          path: 'src/main.rs',
          content:
            'use axum::{Router,routing::get};mod api;fn main(){let _app=Router::new().route("/users",get(api::list));}',
        },
        {
          path: 'src/api.rs',
          content: 'pub async fn list(){load();} fn load(){}',
        },
      ].map((row) => ({ ...row, sha: randomUUID() }));
      try {
        await db.blobCache.createMany({
          data: rows.map(({ sha, content }) => ({ sha, content })),
        });
        const { id } = await db.repositoryAnalysis.create({
          data: {
            repositoryId,
            commitSha: randomUUID(),
            files: { create: rows.map(({ path, sha }) => ({ path, sha })) },
          },
        });
        expect(await service.run(repositoryId, id)).toMatchObject({
          status: 'COMPLETED',
          summary: {
            parsed: 2,
            cargoManifests: 1,
            rustDependencies: 1,
            routes: 1,
          },
        });
        const report = await readRoutes(db, repositoryId, id);
        expect(report.routes[0]).toMatchObject({
          path: '/users',
          handlerId: expect.any(String),
          framework: 'Axum',
        });
        expect(
          await db.codeRelationship.count({
            where: {
              analysisId: id,
              kind: 'CALLS',
              sourceId: report.routes[0].handlerId!,
              targetName: 'load',
              resolution: 'RESOLVED',
            },
          }),
        ).toBe(1);
        expect((await service.run(repositoryId, id)).cached).toBe(true);
      } finally {
        await db.blobCache.deleteMany({
          where: { sha: { in: rows.map((r) => r.sha) } },
        });
      }
    },
  );
});
