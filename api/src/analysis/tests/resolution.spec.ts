import { expect, it } from 'vitest';
import { AnalysisService } from '../analysis.service.js';
import { ParserRegistryService } from '../parsers/parser-registry.service.js';
import { TypeScriptParser } from '../parsers/typescript.parser.js';
import type { ResolutionOptions } from '../resolution/repository-program.js';

const registry = new ParserRegistryService();
registry.register(new TypeScriptParser());
const service = new AnalysisService(registry);
function input(path: string, content: string) {
  return { path, content, fileId: path, analysisId: 'demo', sha: 'demo' };
}
function run(files: Record<string, string>, options: ResolutionOptions = {}) {
  return service.analyzeRepository(
    Object.entries(files).map(([p, c]) => input(p, c)),
    options,
  );
}
it('resolves a three-file Nest-style example', async () => {
  const {
    parsed: [main, base, repo],
  } = await run({
    'src/users.ts': `import {Base} from './base.js';
 import {Repo} from './repo';
 export class Users extends Base {
 constructor(private readonly repo:Repo){super()}
 load(id:number){this.log(); return this.repo.find(id)}
 }
 const service=new Users(new Repo()); service.load(10);`,
    'src/base.ts': 'export class Base { log(){} }',
    'src/repo.ts': 'export class Repo { find(id:number){return id} }',
  });
  const rows = main.relationships
    .filter((e) => e.kind !== 'CONTAINS')
    .map((e) => ({
      kind: e.kind,
      name: e.targetName,
      status: e.resolution,
      target: [main, base, repo]
        .flatMap((f) => f.symbols)
        .find((s) => s.id === e.targetId)?.qualifiedName,
    }));
  if (process.env.SPECTRA_DEBUG === '1') console.table(rows);
  for (const [name, target] of Object.entries({
    './base.js': 'src/base.ts',
    './repo': 'src/repo.ts',
    Base: 'src/base.ts.Base',
    super: 'src/base.ts.Base',
    'this.log': 'src/base.ts.Base.log',
    'this.repo.find': 'src/repo.ts.Repo.find',
    'service.load': 'src/users.ts.Users.load',
    Repo: 'src/repo.ts.Repo',
  }))
    expect(rows).toContainEqual(
      expect.objectContaining({ name, target, status: 'RESOLVED' }),
    );
  expect(main.relationships.every((e) => !!e.targetId)).toBe(true);
});
it('follows named aliases, folder index, barrel re-exports and default imports', async () => {
  const {
    parsed: [a, b, c],
  } = await run({
    'a.ts': "import run,{add as sum} from './lib'; run(); sum()",
    'lib/index.ts': "export {default, f as add} from './f'",
    'lib/f.ts': 'export default function go(){}; export const f=()=>1',
  });
  expect(
    a.relationships.filter((e) => e.kind === 'CALLS').map((e) => e.targetId),
  ).toEqual(c.symbols.slice(1).map((s) => s.id));
  expect(
    b.relationships.filter((e) => e.kind === 'EXPORTS').map((e) => e.targetId),
  ).toEqual(c.symbols.slice(1).map((s) => s.id));
});
it('supports configured paths, namespace imports and implements', async () => {
  const {
    parsed: [a, b],
  } = await run(
    {
      'src/a.ts':
        "import * as api from '@/lib'; class A implements api.I {} api.run()",
      'src/lib.ts': 'export interface I{} export function run(){}',
    },
    { paths: { '@/*': ['src/*'] } },
  );
  expect(a.relationships.find((e) => e.kind === 'IMPLEMENTS')?.targetId).toBe(
    b.symbols[1].id,
  );
  expect(a.relationships.find((e) => e.kind === 'CALLS')?.targetId).toBe(
    b.symbols[2].id,
  );
});
it('keeps missing imports distinct from known external packages', async () => {
  const {
    parsed: [a],
  } = await run(
    {
      'main.ts':
        "import 'node:path'; import 'react/jsx-runtime'; import './missing'; import 'unknown'; missing()",
    },
    { externalPackages: ['react'] },
  );
  expect(
    a.relationships
      .filter((e) => e.kind === 'IMPORTS')
      .map((e) => e.resolution),
  ).toEqual(['EXTERNAL', 'EXTERNAL', 'UNRESOLVED', 'UNRESOLVED']);
  expect(a.relationships.every((e) => e.targetId === null)).toBe(true);
});
it('respects lexical scope even when names repeat', async () => {
  const {
    parsed: [a],
  } = await run({
    'a.ts': 'function f(){} function g(){function f(){} f()} f()',
    'other.ts': 'function f(){}',
  });
  expect(
    a.relationships.filter((e) => e.kind === 'CALLS').map((e) => e.targetId),
  ).toEqual([a.symbols[3].id, a.symbols[1].id]);
});
it('handles cycles and dynamic module imports', async () => {
  const {
    parsed: [a, b],
  } = await run({
    'a.js': "import {b} from './b'; export function a(){b()}",
    'b.js': "export function b(){import('./a.js')}",
  });
  expect(a.relationships.find((e) => e.kind === 'CALLS')?.targetId).toBe(
    b.symbols[1].id,
  );
  expect(b.relationships.find((e) => e.kind === 'IMPORTS')?.targetId).toBe(
    a.symbols[0].id,
  );
});
it('preserves skips and accepts an empty batch', async () => {
  expect(await run({})).toEqual({ parsed: [], skipped: [] });
  expect(
    (await run({ 'a.py': 'pass', 'big.ts': 'x'.repeat(262145) })).skipped.map(
      (x) => x.reason,
    ),
  ).toEqual(['UNSUPPORTED_LANGUAGE', 'FILE_TOO_LARGE']);
});
it('rejects mixed snapshots, duplicate paths, duplicate ids and traversal', async () => {
  const a = input('a.ts', '');
  for (const b of [
    { ...input('b.ts', ''), analysisId: 'other' },
    input('./a.ts', ''),
    { ...a, path: 'b.ts' },
    input('../outside.ts', ''),
  ])
    await expect(service.analyzeRepository([a, b])).rejects.toThrow();
});
it('keeps unresolved receivers and missing exports unlinked', async () => {
  const {
    parsed: [a],
  } = await run({
    'main.ts':
      "import {missing} from './lib'; missing(); function run(obj:any){obj.save()}",
    'lib.ts': 'export class Repo{save(){}}',
  });
  expect(
    a.relationships.filter((e) => e.kind === 'CALLS').map((e) => e.resolution),
  ).toEqual(['UNRESOLVED', 'UNRESOLVED']);
});
it('matches literal require to a JS file and keeps per-file parsing independent', async () => {
  const file = input('main.cjs', "const lib=require('./lib.cjs')");
  const single = await service.analyzeFile(file);
  expect(
    single.status === 'PARSED' &&
      single.result.relationships.find((e) => e.kind === 'IMPORTS')?.resolution,
  ).toBe('UNRESOLVED');
  const {
    parsed: [a, b],
  } = await service.analyzeRepository([
    file,
    input('lib.cjs', 'module.exports=42'),
  ]);
  expect(a.relationships.find((e) => e.kind === 'IMPORTS')?.targetId).toBe(
    b.symbols[0].id,
  );
});