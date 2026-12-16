import { expect, it } from 'vitest';
import { AnalysisService } from '../analysis.service.js';
import { ParserRegistryService } from '../parsers/parser-registry.service.js';
import { TypeScriptParser } from '../parsers/typescript.parser.js';
import { PythonParser } from '../parsers/python/python.parser.js';

const registry = new ParserRegistryService();
registry.register(new PythonParser());
registry.register(new TypeScriptParser());
const engine = new AnalysisService(registry);
async function run(files: Record<string, string>) {
  return (
    await engine.analyzeRepository(
      Object.entries(files).map(([path, content]) => ({
        fileId: path,
        analysisId: 'demo',
        sha: 'fixture',
        path,
        content,
      })),
    )
  ).parsed;
}
it('reads classes, decorators, async methods and typed parameters', async () => {
  const [r] = await run({
    'a.py':
      'LIMIT = 2\nclass A:\n    def __init__(self): pass\n    @staticmethod\n    @trace("x")\n    async def load(x: int = 1, *args, **kw) -> str:\n        return str(x)',
  });
  expect(r.diagnostics).toEqual([]);
  expect(r.symbols.find((s) => s.name === 'LIMIT')?.kind).toBe('CONSTANT');
  expect(r.symbols.find((s) => s.name === '__init__')?.kind).toBe(
    'CONSTRUCTOR',
  );
  const fn = r.symbols.find((s) => s.name === 'load')!;
  expect(fn).toMatchObject({
    kind: 'METHOD',
    isAsync: true,
    isStatic: true,
    returnType: 'str',
    qualifiedName: 'a.py.A.load',
  });
  expect(fn.decorators[1]).toMatchObject({ name: 'trace', arguments: ['"x"'] });
  expect(fn.parameters[0]).toMatchObject({
    name: 'x',
    type: 'int',
    defaultValue: '1',
    optional: true,
  });
  expect(fn.parameters[2]).toMatchObject({ name: 'kw', isRest: true });
});
it('links relative imports, inheritance, self calls, aliases and constructors', async () => {
  const [main, base] = await run({
    'pkg/main.py':
      'from .base import Base, helper as h\nclass Child(Base):\n    def first(self): return self.second()\n    def second(self): return h()\nitem = Child()',
    'pkg/base.py': 'class Base: pass\ndef helper(): return 1',
  });
  for (const [kind, targetName, name] of [
    ['CALLS', 'h', 'helper'],
    ['EXTENDS', 'Base', 'Base'],
    ['CALLS', 'self.second', 'second'],
    ['INSTANTIATES', 'Child', 'Child'],
  ]) {
    const target = [...main.symbols, ...base.symbols].find(
      (s) => s.name === name,
    );
    expect(main.relationships).toContainEqual(
      expect.objectContaining({
        kind,
        targetName,
        targetId: target?.id,
        resolution: 'RESOLVED',
      }),
    );
  }
});
it('handles src layout and module aliases', async () => {
  const [main] = await run({
    'src/main.py': 'import pkg.util as u\nu.go()',
    'src/pkg/util.py': 'def go(): pass',
  });
  expect(main.relationships.find((e) => e.kind === 'CALLS')?.resolution).toBe(
    'RESOLVED',
  );
});
it('resolves a dotted module without an alias', async () => {
  const [main] = await run({
    'a.py': 'import lib.util\nlib.util.go()',
    'lib/util.py': 'def go(): pass',
  });
  expect(main.relationships.find((e) => e.kind === 'CALLS')?.resolution).toBe(
    'RESOLVED',
  );
});
it('handles package init and leaves unknown modules unresolved', async () => {
  const [r] = await run({
    'a.py': 'from pkg import f\nf()\nimport missing\nmissing.f()',
    'pkg/__init__.py': 'def f(): pass',
  });
  expect(
    r.relationships.filter((e) => e.kind === 'CALLS').map((e) => e.resolution),
  ).toEqual(['RESOLVED', 'UNRESOLVED']);
});
it('keeps parameter shadowing unresolved', async () => {
  const [r] = await run({ 'a.py': 'def f(): pass\ndef run(f): return f()' });
  expect(r.relationships.find((e) => e.kind === 'CALLS')?.targetId).toBeNull();
});
it('reports invalid syntax', async () => {
  const [r] = await run({ 'bad.py': 'def broken(:\n  pass' });
  expect(r.diagnostics.some((d) => d.severity === 'ERROR')).toBe(true);
});
it('uses UTF-16 positions and keeps empty files', async () => {
  const [r, empty] = await run({ 'a.py': 'x = "😀"; run()', 'empty.py': '' });
  expect(r.calls[0].range.start.column).toBe('x = "😀"; '.length + 1);
  expect(empty.symbols).toHaveLength(1);
});
it('preserves JS and Python isolation', async () => {
  const [a, b] = await run({
    'main.py': 'def greet(): pass\ngreet()',
    'main.ts': 'function greet(){} greet();',
  });
  for (const r of [a, b])
    expect(r.relationships.find((e) => e.kind === 'CALLS')?.targetId).toBe(
      r.symbols.find((s) => s.name === 'greet')?.id,
    );
});
