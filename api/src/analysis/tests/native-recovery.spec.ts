import { it, expect } from 'vitest';
import { NativeParser } from '../parsers/native/native.parser.js';
async function run(content: string, path = 'src/test.c', header = '') {
  const p = new NativeParser();
  const inputs = [
    { path, content },
    { path: 'src/check.h', content: header },
  ].map((f) => ({ ...f, analysisId: 'demo', fileId: f.path, sha: f.path }));
  const results = await Promise.all(inputs.map((f) => p.parse(f)));
  await p.resolve({ inputs, results });
  return results[0];
}
const errors = (r: Awaited<ReturnType<typeof run>>) =>
  r.diagnostics.filter((d) => d.severity === 'ERROR');
it('recovers header defined do/while statements and preserves nested calls', async () => {
  const r = await run(
    '#include "check.h"\nint f(){return 1;}\nvoid g(){\n CHECK(")",\n f())\n f();\n}',
    undefined,
    '#define CHECK(s,x) do { use(x); } while(0);\n',
  );
  expect(errors(r)).toEqual([]);
  expect(
    r.relationships
      .filter(
        (e) =>
          e.targetName === 'f' &&
          e.kind === 'CALLS' &&
          e.resolution === 'RESOLVED',
      )
      .map((e) => e.range?.start.line),
  ).toEqual([5, 6]);
});
it('does not accept missing semicolons for ordinary macros or unrelated headers', async () => {
  for (const content of [
    '#include "check.h"\nvoid g(){\n CHECK()\n}',
    'void g(){\n UNKNOWN()\n}',
  ]) {
    expect(
      errors(
        await run(
          content,
          undefined,
          '#define CHECK() do {} while(0)\n#define UNKNOWN() do {} while(0);\n',
        ),
      ).length,
    ).toBeGreaterThan(0);
  }
});
it('parses vararg type operands', async () => {
  const r = await run(
    '#include <stdarg.h>\nvoid f(va_list ap){char* s=va_arg(ap,char*);unsigned long x=va_arg(ap,unsigned long long);}',
  );
  expect(errors(r)).toEqual([]);
  expect(r.calls).toHaveLength(2);
  expect(r.calls.map((c) => c.arguments[1])).toEqual([
    'char*',
    'unsigned long long',
  ]);
});
it('retains unrelated syntax errors after normalization', async () => {
  const r = await run('int x(){ va_arg(ap,char*); return ( ; }');
  expect(errors(r)[0].line).toBe(1);
});
it('handles C++ attributes and conditional strings', async () => {
  const r = await run(
    '#if __has_cpp_attribute(clang::fallthrough)\n# // comment\n#endif\nconst char* s =\n#ifdef DEBUG\n "debug";\n#else\n "release";\n#endif\n',
    'x.cpp',
  );
  expect(errors(r)).toEqual([]);
});
it('allows a trailing empty declaration in a class and preserves method edges', async () => {
  const r = await run('struct A {void f(){}; void g(){f();}};', 'x.cpp');
  expect(errors(r)).toEqual([]);
  expect(r.relationships.find((e) => e.kind === 'CALLS')?.resolution).toBe(
    'RESOLVED',
  );
});
it('preserves line numbers across CRLF string continuation', async () => {
  const r = await run(
    'void ok(){}\r\nvoid f(){const char* s="a\\\r\nb";\r\nok();}',
    'x.cpp',
  );
  expect(errors(r)).toEqual([]);
  expect(r.calls.at(-1)?.range.start.line).toBe(4);
});
