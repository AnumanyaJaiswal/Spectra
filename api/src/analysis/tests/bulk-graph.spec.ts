import { it, expect } from 'vitest';
import { prepareGraph } from '../persistence/graph-store.js';
import { analysisFailure } from '../persistence/failure.js';
import { RustParser } from '../parsers/rust/rust.parser.js';
async function sample() {
  return new RustParser().parse({
    path: 'src/main.rs',
    content: 'fn main(){println!("hello");}',
    analysisId: 'a',
    fileId: 'f',
    sha: 'x',
  });
}
it('packs 40k edges into bounded writes and preserves ids, ranges and metadata', async () => {
  const f = await sample();
  const e = f.relationships.find((x) => x.kind === 'CALLS')!;
  f.relationships = Array.from({ length: 40001 }, () => e);
  const plan = prepareGraph('a', [f]);
  expect(plan.edges.length).toBeLessThanOrEqual(12);
  const ids = new Set<string>();
  for (const chunk of plan.edges) {
    expect(Buffer.byteLength(chunk)).toBeLessThanOrEqual(2 * 1024 * 1024);
    const rows = JSON.parse(chunk);
    expect(rows.length).toBeLessThanOrEqual(5000);
    expect(rows[0]).toMatchObject({
      target_name: 'println!',
      target_id: null,
      source_id: e.sourceId,
      metadata: { range: e.range },
    });
    for (const row of rows) ids.add(row.id);
  }
  expect(ids.size).toBe(40001);
  expect(plan.counts.unresolved).toBe(ids.size);
});
it('splits wide rows by bytes before reaching the row limit', async () => {
  const f = await sample();
  f.relationships = Array.from({ length: 30 }, () => ({
    ...f.relationships[0],
    metadata: { payload: 'é'.repeat(50000) },
  }));
  const graph = prepareGraph('a', [f]);
  expect(graph.edges.length).toBe(2);
  expect(graph.edges.flatMap((v) => JSON.parse(v))).toHaveLength(30);
});
it('rejects cross-snapshot writes during preparation', async () => {
  const f = await sample();
  expect(() => prepareGraph('other', [f])).toThrow('Mixed snapshots');
  f.symbols[0].fileId = 'wrong';
  expect(() => prepareGraph('a', [f])).toThrow('Symbol file mismatch');
});
it('distinguishes connection wait from graph transaction expiry', () => {
  expect(analysisFailure({ code: 'P2024' }, 'source')).toContain(
    'pool timeout',
  );
  expect(
    analysisFailure(
      { code: 'P2028', message: 'Transaction already expired' },
      'database',
    ),
  ).toContain('graph save');
  expect(
    analysisFailure(
      {
        code: 'P2028',
        message: 'Unable to start a transaction in the given time',
      },
      'database',
    ),
  ).toContain('pool timeout');
});
