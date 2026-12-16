import { expect, it } from 'vitest';
import { AnalysisService } from '../analysis.service.js';
import { ParserRegistryService } from '../parsers/parser-registry.service.js';
import { JvmParser } from '../parsers/jvm/jvm.parser.js';
import { getSkipReason } from '../../repositories/file-policy.js';
const registry = new ParserRegistryService();
registry.register(new JvmParser());
const service = new AnalysisService(registry);
async function run(files: Record<string, string>) {
  return (
    await service.analyzeRepository(
      Object.entries(files).map(([path, content]) => ({
        fileId: path,
        analysisId: 'test',
        path,
        content,
        sha: 'test',
      })),
    )
  ).parsed;
}
it('reads Java declarations, annotations, constructors and fields', async () => {
  const [r] = await run({
    'A.java':
      'package app; public class A { static final int LIMIT=3; A(int n){} @Deprecated public static String go(String s){return s;} }',
  });
  expect(r.diagnostics).toEqual([]);
  expect(r.symbols.map((s) => s.kind)).toEqual([
    'FILE',
    'CLASS',
    'CONSTANT',
    'CONSTRUCTOR',
    'METHOD',
  ]);
  expect(r.symbols.at(-1)).toMatchObject({
    name: 'go',
    isStatic: true,
    returnType: 'String',
    parameters: [{ name: 's', type: 'String' }],
    decorators: [{ name: 'Deprecated' }],
  });
});
it('resolves Java ancestry and interface links', async () => {
  const [r] = await run({
    'C.java': 'package a; import b.Base; class C extends Base implements I {}',
    'Base.java': 'package b; public class Base {}',
    'I.java': 'package a; interface I {}',
  });
  expect(
    r.relationships
      .filter((e) => e.resolution === 'RESOLVED')
      .map((e) => e.kind),
  ).toEqual(expect.arrayContaining(['IMPORTS', 'EXTENDS', 'IMPLEMENTS']));
});
it('resolves explicit constructors, typed variables and static imports', async () => {
  const [r] = await run({
    'A.java':
      'package app; import static lib.Util.add; import lib.Util; class A { void go(){Util u = new Util(); u.run(); add(2);}}',
    'Util.java':
      'package lib; public class Util { public void run(){} public static int add(int n){return n;} }',
  });
  expect(r.relationships.filter((e) => e.resolution === 'UNRESOLVED')).toEqual(
    [],
  );
  expect(r.relationships.filter((e) => e.kind === 'CALLS')).toHaveLength(2);
  expect(r.relationships.some((e) => e.kind === 'INSTANTIATES')).toBe(true);
});
it('extracts Kotlin parameters, annotations, inheritance and suspend methods', async () => {
  const [r] = await run({
    'A.kt':
      'package app\n@Cool("x")\nclass C(val n: Int) : Base(), I {\n suspend fun foo(a: Int = 1): String = "x"\n}\ninterface I\nopen class Base\n',
  });
  expect(r.diagnostics).toEqual([]);
  expect(r.symbols[1]).toMatchObject({
    name: 'C',
    parameters: [{ name: 'n', type: 'Int' }],
    decorators: [{ name: 'Cool' }],
  });
  expect(r.symbols[2]).toMatchObject({ kind: 'PROPERTY', name: 'n' });
  expect(r.symbols[3]).toMatchObject({
    name: 'foo',
    isAsync: true,
    returnType: 'String',
    parameters: [{ optional: true }],
  });
  expect(r.symbols[4].kind).toBe('INTERFACE');
  expect(
    r.relationships
      .filter((e) => e.kind === 'EXTENDS' || e.kind === 'IMPLEMENTS')
      .map((e) => e.resolution),
  ).toEqual(['RESOLVED', 'RESOLVED']);
});
it('resolves Kotlin import aliases and top level calls', async () => {
  const [r] = await run({
    'A.kt': 'package demo\nimport util.add as sum\nfun run() = sum(2)\n',
    'B.kt': 'package util\nfun add(x: Int) = x+1\n',
  });
  expect(r.relationships.find((e) => e.kind === 'CALLS')).toMatchObject({
    targetName: 'sum',
    resolution: 'RESOLVED',
  });
});
it('connects Kotlin to a Java class with a static method', async () => {
  const [k, j] = await run({
    'Main.kt': 'package app\nimport lib.MathBox\nfun run() = MathBox.add(2)\n',
    'MathBox.java':
      'package lib; public class MathBox {public static int add(int x){return x+1;}}',
  });
  expect(k.relationships.find((e) => e.kind === 'CALLS')?.targetId).toBe(
    j.symbols.at(-1)?.id,
  );
});
it('leaves same-arity overloads and unknown dependencies unresolved', async () => {
  const [r] = await run({
    'A.java':
      'import unknown.X; class A { void go(int n){} void go(String s){} void run(){go(2);} }',
  });
  expect(
    r.relationships
      .filter((e) => e.resolution === 'UNRESOLVED')
      .map((e) => e.targetName),
  ).toEqual(['unknown.X', 'go']);
});
it('retains Kotlin scripts', async () => {
  expect(
    getSkipReason({
      type: 'blob',
      path: 'tool.kts',
      size: 10,
      sha: 'a',
      mode: '100644',
    }),
  ).toBeNull();
  const [r] = await run({ 'tool.kts': 'val x = 2\nprintln(x)\n' });
  expect(r.language).toBe('KOTLIN');
  expect(r.calls[0].calleeName).toBe('println');
});
it('reports broken Java and Kotlin syntax', async () => {
  for (const r of await run({
    'A.java': 'class A { void f(',
    'A.kt': 'fun broken( {',
  }))
    expect(r.diagnostics.some((d) => d.severity === 'ERROR')).toBe(true);
});
