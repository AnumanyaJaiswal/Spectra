import { it, expect } from 'vitest';
import { AnalysisService } from '../analysis.service.js';
import { NativeParser } from '../parsers/native/native.parser.js';
import { ParserRegistryService } from '../parsers/parser-registry.service.js';
const registry = new ParserRegistryService();
registry.register(new NativeParser());
const engine = new AnalysisService(registry);
async function run(files: Record<string, string>) {
  const { parsed } = await engine.analyzeRepository(
    Object.entries(files).map(([path, content]) => ({
      fileId: path,
      path,
      content,
      sha: path,
      analysisId: 'demo',
    })),
  );
  const symbols = parsed.flatMap((f) => f.symbols);
  const edges = parsed.flatMap((f) => f.relationships);
  function edge(name: string) {
    return edges.find((e) => e.kind !== 'CONTAINS' && e.targetName === name);
  }
  function target(name: string) {
    return symbols.find((s) => s.id === edge(name)?.targetId)?.qualifiedName;
  }
  return { parsed, edges, edge, target, symbols };
}
it('registers all native extensions and chooses a grammar for .h', async () => {
  for (const ext of ['c', 'cpp', 'cc', 'cxx', 'h', 'hh', 'hpp', 'hxx'])
    expect(engine.supportsFile('a.' + ext)).toBe(true);
  const { parsed } = await run({
    'c.h': 'int f(void);',
    'x.h': 'class A {};',
    'a.C': 'namespace test {}',
  });
  expect(parsed.map((f) => f.language)).toEqual(['C', 'CPP', 'CPP']);
});
it('links C calls through a prototype to the definition', async () => {
  const { target, edge } = await run({
    'src/main.c':
      '#include "../inc/add.h"\n#include <stdio.h>\nint main(void){printf("%d",add(1,2));}',
    'inc/add.h': 'int add(int,int);',
    'src/add.c': '#include "../inc/add.h"\nint add(int a,int b){return a+b;}',
  });
  expect(target('add')).toBe('src/add.c.add');
  expect(target('../inc/add.h')).toBe('inc/add.h');
  expect(edge('printf')?.resolution).toBe('EXTERNAL');
});
it('handles cyclic and transitive headers', async () => {
  const { target } = await run({
    'm.c': '#include "a.h"\nint m(){return bar();}',
    'a.h': '#include "b.h"\n',
    'b.h': '#include "a.h"\nint bar();',
  });
  expect(target('bar')).toBe('b.h.bar');
});
it('rejects ambiguous include suffixes and unknown headers', async () => {
  const { edges } = await run({
    'app.c': '#include "dup.h"\n#include <unknown.h>\nint run(){return f();}',
    'a/dup.h': 'int f();',
    'b/dup.h': 'int f();',
  });
  expect(edges.filter((e) => e.resolution === 'UNRESOLVED')).toHaveLength(3);
});
it('keeps static functions in the right translation unit', async () => {
  const { target } = await run({
    'a.c': 'static int f(){return 1;} int main(){return f();}',
    'b.c': 'static int f(){return 2;}',
  });
  expect(target('f')).toBe('a.c.f');
});
it('does not guess an unrelated function or a callback', async () => {
  const { edge } = await run({
    'a.c': 'void run(void (*cb)(void)){cb(); missing();}',
    'b.c': 'void missing(){}',
  });
  for (const name of ['cb', 'missing'])
    expect(edge(name)?.resolution).toBe('UNRESOLVED');
});
it('links qualified definitions, instances and pointer receivers', async () => {
  const { target, parsed } = await run({
    'x.hpp': 'namespace lib {class X {public: X(int); int get() const;};}',
    'x.cpp':
      '#include "x.hpp"\nlib::X::X(int i){} int lib::X::get() const {return 1;}',
    'main.cpp':
      '#include "x.hpp"\nint main(){lib::X x(2);lib::X *p=new lib::X(1); return x.get()+p->get();}',
  });
  expect(parsed.flatMap((f) => f.diagnostics)).toEqual([]);
  expect(target('lib::X')).toBe('x.cpp.lib::X::X');
  expect(target('x.get')).toBe('x.cpp.lib::X::get');
  expect(target('p->get')).toBe('x.cpp.lib::X::get');
});
it('resolves inherited calls, this and typed parameters', async () => {
  const { target } = await run({
    'a.cc':
      'struct Base {int read(){return 1;}}; struct Child: public Base {int f(){return this->read()+read();}}; int run(Child& c){return c.read();}',
  });
  expect(target('Base')).toBe('a.cc.Base');
  for (const n of ['this->read', 'read', 'c.read'])
    expect(target(n), n).toBe('a.cc.Base::read');
});
it('handles using namespace and templates', async () => {
  const { target } = await run({
    'a.cxx':
      'namespace a { template<class T> T id(T x){return x;} } using namespace a; int main(){return id<int>(2);}',
  });
  expect(target('id<int>')).toBe('a.cxx.a::id');
});
it('matches overloads by argument count, defaults and literal types', async () => {
  const { edges, symbols, target } = await run({
    'a.cpp':
      'int f(int a){return 0;} int f(double a){return 1;} int g(int a,int b=1){return a+b;} int main(){f(1);f(2.0);g(3);}',
  });
  expect(
    edges
      .filter((e) => e.kind === 'CALLS' && e.targetName === 'f')
      .map((e) => symbols.find((s) => s.id === e.targetId)?.parameters[0].type),
  ).toEqual(['int', 'double']);
  expect(target('g')).toBe('a.cpp.g');
});
it('leaves indistinguishable overloads unresolved', async () => {
  const { edge } = await run({
    'a.cpp': 'void f(int);void f(float);template<class T> void run(T v){f(v);}',
  });
  expect(edge('f')?.resolution).toBe('UNRESOLVED');
});
it('classifies standard containers and algorithms', async () => {
  const { edge } = await run({
    'a.cpp':
      '#include <vector>\n#include <algorithm>\nint main(){std::vector<int> v; v.push_back(1);std::sort(v.begin(),v.end());}',
  });
  for (const n of [
    'vector',
    'algorithm',
    'v.push_back',
    'std::sort',
    'v.begin',
    'v.end',
  ])
    expect(edge(n)?.resolution).toBe('EXTERNAL');
});
it('prefers local definitions to standard names', async () => {
  const { target } = await run({
    'a.c': 'int printf(int a){return a;} int f(){return printf(3);}',
  });
  expect(target('printf')).toBe('a.c.printf');
});
it('reports malformed syntax without breaking the next file', async () => {
  const { parsed } = await run({
    'bad.cpp': 'int main( {',
    'good.c': 'int good(void){return 1;}',
  });
  expect(parsed[0].diagnostics.length).toBeGreaterThan(0);
  expect(parsed[1].diagnostics).toEqual([]);
});
it('links function macros and simple aliases to their definitions', async () => {
  const { target } = await run({
    'm.c': '#include "mac.h"\nint main(){return INCR(1)+alloc(4);}',
    'mac.h': '#define INCR(x) ((x)+1)\n#define alloc malloc\n',
  });
  expect(target('INCR')).toBe('mac.h.INCR');
  expect(target('alloc')).toBe('mac.h.alloc');
});
it('resolves namespace definitions outside the namespace body', async () => {
  const { target } = await run({
    'math.hpp': 'namespace lib {int f();}',
    'impl.cpp': '#include "math.hpp"\nint lib::f(){return 1;}',
    'main.cpp': '#include "math.hpp"\nint main(){return lib::f();}',
  });
  expect(target('lib::f')).toBe('impl.cpp.lib::f');
});
it('uses the block-local receiver without leaking into outer code', async () => {
  const { target, edges, symbols } = await run({
    'x.cpp':
      'class A {public:void f(){}}; class B {public:void f(){}}; int main(){A x; {B x; x.f();} x.f();}',
  });
  expect(target('x.f')).toBe('x.cpp.B::f');
  expect(
    symbols.find(
      (s) =>
        s.id === edges.filter((e) => e.targetName === 'x.f').at(-1)?.targetId,
    )?.qualifiedName,
  ).toBe('x.cpp.A::f');
});
it('matches const and mutable receivers separately', async () => {
  const { edges, symbols } = await run({
    'x.cpp':
      'class LIB_API X {public:int f() const {return 1;} int f(){return 2;}}; int run(const X& a, X& b){return a.f()+b.f();}',
  });
  expect(
    edges
      .filter((e) => e.kind === 'CALLS')
      .map(
        (e) => symbols.find((s) => s.id === e.targetId)?.metadata?.constMethod,
      ),
  ).toEqual([true, false]);
});
it('keeps cast arguments but does not create calls to cast keywords', async () => {
  const { edges } = await run({
    'x.cpp': 'int g(){return 1;} int main(){return static_cast<int>(g());}',
  });
  expect(
    edges.filter((e) => e.kind === 'CALLS').map((e) => e.targetName),
  ).toEqual(['g']);
});
