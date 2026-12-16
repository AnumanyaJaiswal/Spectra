// Run after npm run build. Use only a dedicated, migrated test database.
// Iska kaam hai automatically check karna ki repository import hone se lekar static analysis complete hone aur uski reports API se milne tak sab kuch properly kaam kar raha hai ya nahi.
// Run after npm run build. Use only a dedicated, migrated test database.
import 'reflect-metadata';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { Test } from '@nestjs/testing';
import { ValidationPipe } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import request from 'supertest';
import { AnalysisHttpModule } from '../dist/analysis/http/analysis-http.module.js';
import { PrismaService } from '../dist/prisma/prisma.service.js';
import { GitHubService } from '../dist/github/github.service.js';
import { SnapshotAnalysisService } from '../dist/analysis/persistence/snapshot-analysis.service.js';

test(
  'repository import -> database job -> static HTTP reports',
  // Includes all five sequential subtests, three job waits and cleanup.
  { timeout: 360_000 },
  async (t) => {
    const url = process.env.TEST_DATABASE_URL;
    assert.ok(
      url,
      'Set TEST_DATABASE_URL to a separate migrated test database',
    );
    process.env.DATABASE_URL = url;
    process.env.STORAGE_CLEANUP_ENABLED = 'false';
    const owner = 'test-owner',
      name = randomUUID(),
      repoUrl = 'https://github.com/' + owner + '/' + name;
    const githubId = Number.parseInt(name.replaceAll('-', '').slice(0, 13), 16);
    const files = [
      {
        path: 'main.ts',
        content:
          "import {Get,Controller} from '@nestjs/common';import {load} from './service'; @Controller('users') export class Users{@Get(':id') find(){return load()}}",
      },
      { path: 'service.ts', content: 'export function load(){return 1}' },
    ].map((f) => ({ ...f, sha: randomUUID() }));
    let release;
    const gate = new Promise((resolve) => {
      release = resolve;
    });
    t.signal.addEventListener('abort', () => release(), { once: true });
    const github = {
      getRepository: async () => ({
        owner: { login: owner },
        name,
        id: githubId,
        html_url: repoUrl,
        default_branch: 'main',
        stargazers_count: 0,
      }),
      getHead: async () => ({ commitSha: 'test', treeSha: 'test' }),
      getTree: async () =>
        files.map((f) => ({
          sha: f.sha,
          path: f.path,
          type: 'blob',
          mode: '100644',
          size: f.content.length,
        })),
      getLanguages: async () => ({ TypeScript: 200 }),
      getText: async (_owner, _repo, sha) => {
        await gate;
        return files.find((f) => f.sha === sha).content;
      },
    };
    async function boot() {
      const m = await Test.createTestingModule({
        imports: [
          ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true }),
          AnalysisHttpModule,
        ],
      })
        .overrideProvider(GitHubService)
        .useValue(github)
        .compile();
      const app = m.createNestApplication();
      app.useGlobalPipes(
        new ValidationPipe({ whitelist: true, transform: true }),
      );
      await app.init();
      return app;
    }
    let app = await boot();
    let http = request(app.getHttpServer()),
      db = app.get(PrismaService);
    const importRepo = () =>
      http.post('/repositories/import').send({ url: repoUrl }).expect(201);
    let base, id, repo;
    async function finished() {
      const deadline = Date.now() + 90_000;
      let lastStatus = 'NO_RESPONSE';
      while (Date.now() < deadline) {
        const { body } = await http
          .get(base)
          .timeout({
            deadline: Math.min(30_000, Math.max(1, deadline - Date.now())),
          })
          .expect(200);
        lastStatus = body.status;
        if (body.status === 'FAILED' || body.status === 'PARTIAL') {
          assert.fail(
            'Unexpected job status ' +
              body.status +
              ': ' +
              (body.error || JSON.stringify(body.summary)),
          );
        }
        if (body.status === 'COMPLETED') return body;
        await sleep(500);
      }
      assert.fail(
        'Snapshot ' + id + ' timed out after 90s. Last status: ' + lastStatus,
      );
    }
    try {
      await t.test(
        'returns before downloading; coalesces a second request',
        async () => {
          const first = (await importRepo()).body;
          repo = first.repositoryId;
          id = first.analysisId;
          base = '/repositories/' + repo + '/analyses/' + id + '/static';
          assert.equal(first.analysis.status, 'PENDING');
          const second = (await importRepo()).body;
          assert.equal(second.analysisId, id);
          assert.equal(second.reused, true);
          assert.ok(['PENDING', 'RUNNING'].includes(second.analysis.status));
          await http.get(base + '/symbols').expect(409);
          await http.get(base + '/routes').expect(409);
          await http.get(base + '/graph').expect(409);
          await http.post(base).expect(202);
          release();
          assert.equal((await finished()).summary.routes, 1);
        },
      );
      await t.test('keeps repository explorer and cache working', async () => {
        const { body } = await http
          .get('/repositories/' + repo + '/tree?analysisId=' + id)
          .expect(200);
        assert.equal(body.entries.length, 2);
        await http
          .get(
            '/repositories/' +
              repo +
              '/files/' +
              body.entries[0].id +
              '?analysisId=' +
              id,
          )
          .expect(200);
        assert.equal((await importRepo()).body.analysis.cached, true);
        assert.equal((await http.post(base).expect(202)).body.cached, true);
      });
      await t.test(
        'pages symbols, reads direct calls, routes and focused diagrams',
        async () => {
          const first = (await http.get(base + '/symbols?limit=1').expect(200))
            .body;
          const second = (
            await http
              .get(base + '/symbols?limit=1&after=' + first.nextAfter)
              .expect(200)
          ).body;
          assert.notEqual(first.items[0].id, second.items[0].id);
          const method = (
            await http.get(base + '/symbols?kind=METHOD&q=find').expect(200)
          ).body.items[0];
          const routes = (await http.get(base + '/routes').expect(200)).body;
          assert.equal(routes.routes[0].handlerId, method.id);
          assert.equal(routes.routes[0].path, '/users/:id');
          const calls = (
            await http
              .get(base + '/relationships?kind=CALLS&sourceId=' + method.id)
              .expect(200)
          ).body.items;
          assert.equal(calls[0].targetName, 'load');
          for (const view of ['files', 'calls', 'inheritance'])
            await http.get(base + '/graph?view=' + view).expect(200);
          const graph = (
            await http
              .get(
                base +
                  '/graph?view=calls&format=mermaid&depth=1&focus=' +
                  method.id,
              )
              .expect(200)
          ).body;
          assert.match(graph.diagram, /CALLS/);
        },
      );
      await t.test(
        'validates filters, UUIDs, graph focus and snapshot ownership',
        async () => {
          for (const path of [
            '/symbols?limit=101',
            '/symbols?kind=bogus',
            '/graph?view=wrong',
            '/graph?depth=11',
            '/graph?focus=' + randomUUID(),
            '/relationships?sourceId=bad',
          ])
            await http.get(base + path).expect(400);
          await http.get(base.replace(id, 'bad')).expect(400);
          for (const suffix of [
            '',
            '/symbols',
            '/graph',
            '/relationships',
            '/routes',
          ])
            await http
              .get(base.replace(repo, randomUUID()) + suffix)
              .expect(404);
        },
      );
      await t.test(
        'retries failed analysis and resumes pending work after restart',
        async () => {
          const where = { id };
          const fail = () =>
            db.repositoryAnalysis.update({
              where,
              data: { staticAnalysisStatus: 'FAILED' },
            });
          await fail();
          await http.post(base).expect(202);
          await finished();
          await fail();
          await app
            .get(SnapshotAnalysisService)
            .run(repo, id, {}, false, 'enqueue');
          await app.close();
          app = await boot();
          http = request(app.getHttpServer());
          db = app.get(PrismaService);
          assert.equal((await finished()).summary.routes, 1);
        },
      );
    } finally {
      release();
      try {
        await db.repository.deleteMany({ where: { url: repoUrl, name } });
        await db.blobCache.deleteMany({
          where: { sha: { in: files.map((f) => f.sha) } },
        });
      } finally {
        await app.close();
      }
    }
  },
);