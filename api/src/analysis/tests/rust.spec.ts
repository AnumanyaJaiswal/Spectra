import { expect, it } from 'vitest';
import { AnalysisService } from '../analysis.service.js';
import { ParserRegistryService } from '../parsers/parser-registry.service.js';
import { RustParser } from '../parsers/rust/rust.parser.js';
import { loadCargo, type Crates } from '../parsers/rust/cargo.js';
const registry = new ParserRegistryService();
registry.register(new RustParser());
const engine = new AnalysisService(registry);
async function run(
  input: Record<string, string> | string,
  crates: Crates = new Map(),
) {
  const files = typeof input === 'string' ? { 'src/main.rs': input } : input;
  const { parsed } = await engine.analyzeRepository(
    Object.entries(files).map(([path, content]) => ({
      path,
      fileId: path,
      sha: path,
      content,
      analysisId: 'a',
    })),
    { crates },
  );
  const edges = parsed.flatMap((f) => f.relationships),
    symbols = parsed.flatMap((f) => f.symbols);
  const edge = (n: string) =>
    edges.find((e) => e.targetName === n && e.kind !== 'CONTAINS');
  const target = (n: string) =>
    symbols.find((s) => s.id === edge(n)?.targetId)?.qualifiedName;
  return {
    parsed,
    symbols,
    edges,
    edge,
    target,
    routes: parsed.flatMap((f) => f.routes ?? []),
  };
}
it('links ordinary calls and async functions', async () => {
  const r = await run(
    'async fn get(id:u32)->u32{id} async fn run(){get(1).await;}',
  );
  expect(r.target('get')).toBe('src/main.rs.get');
  expect(r.symbols.find((s) => s.name === 'get')).toMatchObject({
    isAsync: true,
    returnType: 'u32',
  });
});
it('links mod and grouped aliases across files', async () => {
  const r = await run({
    'src/main.rs':
      'mod api; use crate::api::{foo as run,bar}; fn main(){run();bar();}',
    'src/api.rs': 'pub fn foo(){} pub fn bar(){}',
  });
  expect(r.target('api')).toBe('src/api.rs');
  expect(r.target('run')).toBe('src/api.rs.foo');
  expect(r.target('bar')).toBe('src/api.rs.bar');
});
it('handles mod.rs, super and self', async () => {
  const r = await run({
    'src/lib.rs': 'mod a; fn root(){}',
    'src/a/mod.rs': 'fn local(){} fn f(){super::root();self::local();}',
  });
  expect(r.target('super::root')).toBe('src/lib.rs.root');
  expect(r.target('self::local')).toBe('src/a/mod.rs.local');
});
it('keeps inline modules distinct', async () => {
  const r = await run(
    'mod a{pub fn go(){}} mod b{pub fn go(){}} fn main(){a::go();b::go();}',
  );
  expect(r.target('a::go')).toBe('src/main.rs.a::go');
  expect(r.target('b::go')).toBe('src/main.rs.b::go');
});
it('links trait implementation and method calls', async () => {
  const r = await run(
    'trait Read{fn read(&self);} struct S{} impl Read for S{fn read(&self){self.print();}} impl S{fn print(&self){}}',
  );
  expect(r.symbols.find((s) => s.id === r.edge('Read')?.sourceId)?.name).toBe(
    'S',
  );
  expect(r.target('Read')).toBe('src/main.rs.Read');
  expect(r.target('self.print')).toBe('src/main.rs.S::print');
});
it('tracks Self constructors and typed receivers', async () => {
  const r = await run(
    'struct Db{} impl Db{fn new()->Self{Self{}} fn go(&self){}} fn f(db:&Db){let x=Db::new(); x.go();db.go();}',
  );
  for (const n of ['x.go', 'db.go'])
    expect(r.target(n)).toBe('src/main.rs.Db::go');
});
it('handles enum variants and struct literals', async () => {
  const r = await run(
    'enum E{A(u8)} struct T{id:u8} fn f(){let t=T{id:1}; E::A(3);}',
  );
  expect(r.target('E::A')).toBe('src/main.rs.E::A');
  expect(r.target('T')).toBe('src/main.rs.T');
});
it('classifies std paths and macros without guessing unknown crates', async () => {
  const r = await run(
    'use std::fs; fn f(){fs::read("x"); println!("ok");missing::run();}',
  );
  expect(r.edge('fs::read')?.resolution).toBe('EXTERNAL');
  expect(r.edge('println!')?.resolution).toBe('EXTERNAL');
  expect(r.edge('missing::run')?.resolution).toBe('UNRESOLVED');
});
it('uses nearest Cargo manifest and renamed dependencies', async () => {
  const { modules } = await loadCargo(
    [{ path: 'a/Cargo.toml', id: '1', sha: 'x', size: null, skipReason: null }],
    async () =>
      new Map([
        [
          '1',
          '[package]\nname="demo"\n[dependencies]\njson={package="serde_json",version="1"}',
        ],
      ]),
  );
  const r = await run(
    {
      'a/src/main.rs': 'fn f(){json::parse();}',
      'b/src/main.rs': 'fn f(){json::parse();}',
    },
    modules,
  );
  expect(
    r.edges.filter((e) => e.kind === 'CALLS').map((e) => e.resolution),
  ).toEqual(['EXTERNAL', 'UNRESOLVED']);
});
it('links chained Axum handlers to the right files', async () => {
  const r = await run({
    'src/main.rs':
      'use axum::{Router,routing::get}; mod api; fn main(){Router::new().route("/users/{id}", get(api::read).post(api::edit));}',
    'src/api.rs': 'pub async fn read(){} pub async fn edit(){}',
  });
  expect(r.routes.map((x) => x.method)).toEqual(['GET', 'POST']);
  expect(r.routes[0]).toMatchObject({
    framework: 'Axum',
    parameters: ['id'],
    handlerId: r.symbols.find((s) => s.name === 'read')!.id,
  });
});
it('handles aliases and dynamic paths', async () => {
  const r = await run(
    'use axum::{Router as R,routing::get as g};fn home(){} fn main(){let app=R::new();app.route(PATH,g(home));}',
  );
  expect(r.routes[0]).toMatchObject({
    path: null,
    scope: 'DYNAMIC',
    method: 'GET',
  });
});
it('maps Rocket mounts to handlers', async () => {
  const r = await run(
    '#[get("/user/<id>")] fn user(id:u32){} fn main(){rocket::build().mount("/v1",routes![user]);}',
  );
  expect(r.routes[0]).toMatchObject({
    path: '/v1/user/<id>',
    framework: 'Rocket',
    method: 'GET',
    parameters: ['id'],
  });
});
it('ignores unrelated route calls', async () => {
  expect((await run('fn f(){client.route("/",get(home));}')).routes).toEqual(
    [],
  );
});
it('does not guess ambiguous targets', async () => {
  expect(
    (await run('fn a(){} fn a(){} fn f(){a();}')).edge('a')?.resolution,
  ).toBe('UNRESOLVED');
});
it('reports syntax errors', async () => {
  expect(
    (await run('fn broken( {')).parsed[0].diagnostics.length,
  ).toBeGreaterThan(0);
});
it('keeps parameter callbacks from binding to an unrelated function', async () => {
  const r = await run('fn callback(){} fn run(callback:fn()){callback();}');
  expect(r.edge('callback')?.resolution).toBe('UNRESOLVED');
});
it('links a local path dependency when crate name is unique', async () => {
  const manifests = new Map([
    ['a', '[package]\nname="app"\n[dependencies]\ncommon={path="../common"}'],
    ['b', '[package]\nname="common"'],
  ]);
  const { modules } = await loadCargo(
    ['app', 'common'].map((n, i) => ({
      path: n + '/Cargo.toml',
      id: i ? 'b' : 'a',
      sha: n,
      size: 99,
      skipReason: null,
    })),
    async () => manifests,
  );
  const r = await run(
    {
      'app/src/main.rs': 'fn main(){common::work();}',
      'common/src/lib.rs': 'pub fn work(){}',
    },
    modules,
  );
  expect(r.target('common::work')).toBe('common/src/lib.rs.work');
});
it('handles a Cargo alias for Axum and nested use trees', async () => {
  const { modules } = await loadCargo(
    [{ path: 'Cargo.toml', id: 'm', size: 100, sha: 'x', skipReason: null }],
    async () =>
      new Map([['m', '[dependencies]\nweb={package="axum",version="0.8"}']]),
  );
  const r = await run(
    'use web::{Router,routing::{get,post}};fn h(){} fn f(){Router::new().route("/x",get(h));}',
    modules,
  );
  expect(r.routes[0]).toMatchObject({ framework: 'Axum', handler: 'h' });
});
it.each([
  'fn f(){let _ = async |x| {x};}',
  'struct A<T, const N:bool=false>(T);',
  'fn f(n:u8){match n {0..64=>(),_=>()}}',
  'fn f(x:X){match x {X {0: Y::A, ..}=>(),_=>()}}',
  'fn f(x:X){match x {default@X::A=>(),_=>()}}',
  'macro_rules! m { ($x:ident)=>{ other!([$] $x); } }',
  'impl T for Manager<diesel::Wrapper::<diesel::Connection>\n> {fn run(){}}',
])('accepts Rust syntax %s', async (code) => {
  const r = await run(code);
  expect(r.parsed[0].diagnostics.filter((d) => d.severity === 'ERROR')).toEqual(
    [],
  );
});
it('keeps a real syntax failure alongside recoverable tokens', async () => {
  const r = await run(
    'fn f(x:X){match x {default@X::A=>(),_=>()}}\nfn broken( {',
  );
  expect(r.parsed[0].diagnostics).toContainEqual(
    expect.objectContaining({
      severity: 'ERROR',
      line: expect.any(Number),
      column: expect.any(Number),
    }),
  );
});
it('links reexports, typed fields and std macro aliases', async () => {
  const r = await run(
    'mod a{pub fn go(){}} pub use crate::a::go as start; struct B{} impl B{fn run(&self){}} struct C{b:B} impl C{fn f(&self){self.b.run(); crate::start();}} use std::println as out;fn main(){out!("ok");}',
  );
  expect(r.target('crate::start')).toBe('src/main.rs.a::go');
  expect(r.target('self.b.run')).toBe('src/main.rs.B::run');
  expect(r.edge('out!')?.resolution).toBe('EXTERNAL');
});
it('keeps conflicting and cyclic reexports unresolved', async () => {
  const r = await run(
    'mod a{pub fn go(){}} mod b{pub fn go(){}} pub use self::a::*; pub use self::b::*;pub use crate::x as y;pub use crate::y as x;fn main(){go();x();}',
  );
  expect(r.edge('go')?.resolution).toBe('UNRESOLVED');
  expect(r.edge('x')?.resolution).toBe('UNRESOLVED');
});
it('selects Cargo paths despite duplicate packages and a build script', async () => {
  const modules: Crates = new Map(
    ['app', 'a', 'b'].map((dir) => [
      dir,
      {
        name: dir === 'app' ? dir : 'pkg',
        deps: new Set<string>(),
        aliases: new Map([['lib', 'pkg']]),
        paths: new Map([['lib', 'a']]),
      },
    ]),
  );
  const r = await run(
    {
      'app/src/main.rs': 'fn main(){lib::build();lib::go();}',
      'a/build.rs': 'fn main(){}',
      'a/src/lib.rs':
        'pub fn build(){} mod task{pub fn go(){}} pub use self::task::*;',
      'b/src/lib.rs': 'pub fn build(){}',
    },
    modules,
  );
  expect(r.target('lib::build')).toBe('a/src/lib.rs.build');
  expect(r.target('lib::go')).toBe('a/src/lib.rs.task::go');
});
it('resolves parent imports and preserves call text after recovery', async () => {
  const r = await run(
    'fn helper(){} mod tests{use super::*;fn f(){helper();}} fn g(x:X){send(match x {default@X::A=>(),_=>()});}',
  );
  expect(r.target('helper')).toBe('src/main.rs.helper');
  expect(
    r.parsed[0].calls.find((c) => c.calleeName === 'send')?.expression,
  ).toContain('default@X');
});
it('resolves macro_use via a local crate reexport', async () => {
  const modules: Crates = new Map(
    ['app', 'lib', 'mac'].map((dir) => [
      dir,
      {
        name: dir,
        deps: new Set<string>(),
        aliases: new Map([
          ['lib', 'lib'],
          ['mac', 'mac'],
        ]),
        paths: new Map([
          ['lib', 'lib'],
          ['mac', 'mac'],
        ]),
      },
    ]),
  );
  const r = await run(
    {
      'app/src/main.rs': '#[macro_use] extern crate lib; fn main(){hello!();}',
      'lib/src/lib.rs': 'pub use mac::*;',
      'mac/src/lib.rs': '#[proc_macro] pub fn hello(){}',
    },
    modules,
  );
  expect(r.target('hello!')).toBe('mac/src/lib.rs.hello');
});
