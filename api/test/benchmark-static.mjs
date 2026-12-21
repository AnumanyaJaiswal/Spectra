import 'reflect-metadata';
import pg from 'pg';
import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../dist/prisma/prisma.service.js';
import { RepositoriesService } from '../dist/repositories/repositories.service.js';
import { AnalysisService } from '../dist/analysis/analysis.service.js';
import { ParserRegistryService } from '../dist/analysis/parsers/parser-registry.service.js';
import { TypeScriptParser } from '../dist/analysis/parsers/typescript.parser.js';
import { SnapshotAnalysisService } from '../dist/analysis/persistence/snapshot-analysis.service.js';
import { AnalysisReader } from '../dist/analysis/http/analysis-reader.js';
import { GraphService } from '../dist/analysis/graph/graph.service.js';

const url = process.env.TEST_DATABASE_URL;
if (!url) throw Error('Set TEST_DATABASE_URL to a migrated test database');
const db = new PrismaService(new ConfigService({ DATABASE_URL: url }));
const id = randomUUID();
const shas = Array.from({ length: 18 }, () => randomUUID());
const files = Array.from({ length: 20 }, (_, i) => ({
  path: 'file' + i + '.ts',
  sha: shas[i % 18],
}));
let calls = 0,
  active = 0,
  peak = 0,
  sql = 0;
const github = {
  async getText() {
    calls++;
    active++;
    peak = Math.max(peak, active);
    try {
      await sleep(20);
      return "import { helper } from './file0'; export function value(){return helper()} export function helper(){return 42} export class Base {} export class Child extends Base {}";
    } finally {
      active--;
    }
  },
};
const registry = new ParserRegistryService();
registry.register(new TypeScriptParser());
const service = new SnapshotAnalysisService(
  db,
  new RepositoriesService(db, github),
  new AnalysisService(registry),
);
const reader = new AnalysisReader(db, new GraphService(db));
const original = pg.Client.prototype.query;
pg.Client.prototype.query = function (...args) {
  sql++;
  return original.apply(this, args);
};
async function measure(stage, fn) {
  sql = calls = peak = 0;
  const start = performance.now();
  const result = await fn();
  console.log(stage, {
    ms: Math.round(performance.now() - start),
    sql,
    calls,
    peak,
  });
  assert(sql > 0);
  return result;
}
try {
  await db.repository.create({
    data: {
      id,
      owner: 'bench',
      name: id,
      url: 'https://example.invalid/' + id,
      githubId: BigInt('0x' + id.replaceAll('-', '').slice(0, 15)),
    },
  });
  const snap = await db.repositoryAnalysis.create({
    data: {
      repositoryId: id,
      commitSha: randomUUID(),
      files: { create: files },
    },
  });
  for (const stage of ['cold', 'rebuild', 'cached']) {
    const r = await measure(stage, () =>
      service.run(id, snap.id, {}, stage === 'rebuild'),
    );
    assert.equal(r.status, 'COMPLETED');
    assert.equal(r.summary.parsed, 20);
    assert.equal(r.cached, stage === 'cached');
    assert.equal(calls, stage === 'cold' ? 18 : 0);
  }
  // Instrument only this isolated benchmark. Production transaction settings stay unchanged.
  let elapsed = 0;
  const graphs = new GraphService({
    async $transaction(...args) {
      const start = performance.now();
      const data = await db.$transaction(...args);
      elapsed = performance.now() - start;
      return data;
    },
  });
  for (const view of ['files', 'calls', 'inheritance']) {
    const result = await measure(view, () => graphs.getGraph(id, snap.id, view));
    assert.equal(result.analysisId, snap.id);
    console.log(view, {
      transactionMs: +elapsed.toFixed(2),
      bytes: Buffer.byteLength(JSON.stringify(result)),
      nodes: result.nodes.length,
      edges: result.edges.length,
    });
  }
  await measure('status', () => reader.status(id, snap.id));
  await measure('symbols', () => reader.symbols(id, snap.id, { limit: 20 }));
} finally {
  pg.Client.prototype.query = original;
  try {
    await db.repository.deleteMany({ where: { id } });
    await db.blobCache.deleteMany({ where: { sha: { in: shas } } });
  } finally {
    await db.$disconnect();
  }
}
