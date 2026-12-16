import { it, expect, vi } from 'vitest';
import { AnalysisService } from '../analysis.service.js';
import { ParserRegistryService } from '../parsers/parser-registry.service.js';
import { TypeScriptParser } from '../parsers/typescript.parser.js';
import { createFileResult } from '../parsers/file-result.js';
import type { CodeParser, ParserBatch } from '../types/parser.interface.js';

function file(path: string, content = '') {
  return { path, content, fileId: path, analysisId: 'demo', sha: 'demo' };
}
function setup() {
  const registry = new ParserRegistryService();
  const ts = new TypeScriptParser();
  registry.register(ts);
  const resolve = vi.fn(async (batch: ParserBatch) => {
    await Promise.resolve();
    for (const result of batch.results)
      result.diagnostics.push({ severity: 'INFO', message: 'resolved' });
  });
  // Test double only. Never registered in the production module.
  const fixture: CodeParser = {
    name: 'fixture',
    version: '1',
    languages: ['PYTHON'],
    extensions: ['.py'],
    resolve,
    async parse(input) {
      return createFileResult(this, input, 'PYTHON', {
        start: { line: 1, column: 1 },
        end: { line: 1, column: 1 },
      }).result;
    },
  };
  registry.register(fixture);
  return { ts, fixture, resolve, service: new AnalysisService(registry) };
}
it('isolates parser batches, awaits resolution and preserves JS/TS links and order', async () => {
  const { ts, resolve, service } = setup();
  const spy = vi.spyOn(ts, 'resolve');
  const { parsed, skipped } = await service.analyzeRepository([
    file('main.ts', "import {add} from './math.js'; add()"),
    file('a.py'),
    file('math.js', 'export function add(){}'),
    file('b.py'),
    file('notes.md'),
  ]);
  expect(spy).toHaveBeenCalledTimes(1);
  expect(spy.mock.calls[0][0].inputs.map((f) => f.path)).toEqual([
    'main.ts',
    'math.js',
  ]);
  expect(resolve).toHaveBeenCalledTimes(1);
  expect(resolve.mock.calls[0][0].inputs.map((f) => f.path)).toEqual([
    'a.py',
    'b.py',
  ]);
  expect(parsed.map((f) => f.path)).toEqual([
    'main.ts',
    'a.py',
    'math.js',
    'b.py',
  ]);
  expect(parsed[1].diagnostics[0].message).toBe('resolved');
  expect(
    parsed[0].relationships.some(
      (r) =>
        r.kind === 'CALLS' &&
        parsed[2].symbols.some((s) => s.name === 'add' && s.id === r.targetId),
    ),
  ).toBe(true);
  expect(skipped[0].reason).toBe('UNSUPPORTED_LANGUAGE');
});
it('keeps parse-only results out of TypeScript', async () => {
  const { ts, fixture, service } = setup();
  delete fixture.resolve;
  const spy = vi.spyOn(ts, 'resolve');
  const { parsed } = await service.analyzeRepository([file('a.py')]);
  expect(spy).not.toHaveBeenCalled();
  expect(parsed[0].symbols[0].qualifiedName).toBe('a.py');
});
it('rejects a parser returning another snapshot', async () => {
  const { fixture, service } = setup();
  const bad = await fixture.parse(file('a.py'));
  bad.analysisId = 'other';
  fixture.parse = async () => bad;
  await expect(service.analyzeFile(file('a.py'))).rejects.toThrow(
    'does not match',
  );
});
it('rejects a symbol from another file', async () => {
  const { fixture, service } = setup();
  const bad = await fixture.parse(file('a.py'));
  bad.symbols[0].fileId = 'other';
  fixture.parse = async () => bad;
  await expect(service.analyzeFile(file('a.py'))).rejects.toThrow('ownership');
});