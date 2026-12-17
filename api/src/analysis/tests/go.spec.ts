import { it, expect } from 'vitest';
import { AnalysisService } from '../analysis.service.js';
import { ParserRegistryService } from '../parsers/parser-registry.service.js';
import { GoParser } from '../parsers/go/go.parser.js';
import { loadGoModules, type GoModules } from '../parsers/go/modules.js';
const registry = new ParserRegistryService();
registry.register(new GoParser());
const service = new AnalysisService(registry);
async function run(
  files: Record<string, string>,
  goModules: GoModules = new Map([
    ['.', { name: 'demo', requires: new Set<string>() }],
  ]),
) {
  const { parsed } = await service.analyzeRepository(
    Object.entries(files).map(([path, content]) => ({
      path,
      fileId: path,
      analysisId: 'demo',
      sha: path,
      content: content + '\n',
    })),
    { goModules },
  );
  const edges = parsed.flatMap((f) => f.relationships),
    symbols = parsed.flatMap((f) => f.symbols);
  const edge = (name: string) =>
    edges.find((e) => e.kind !== 'CONTAINS' && e.targetName === name);
  const target = (name: string) =>
    symbols.find((s) => s.id === edge(name)?.targetId)?.qualifiedName;
  return {
    parsed,
    edges,
    symbols,
    edge,
    target,
    routes: parsed.flatMap((f) => f.routes ?? []),
  };
}
it('links same package calls across files', async () => {
  const r = await run({
    'app/a.go': 'package app\nfunc X(){helper()}',
    'app/b.go': 'package app\nfunc helper(){}',
    'b/helper.go': 'package app\nfunc helper(){}',
  });
  expect(r.target('helper')).toBe('app/b.go.helper');
});
it('uses package names and local aliases', async () => {
  const r = await run({
    'app.go':
      'package main\nimport u "demo/data"\nfunc main(){u.Load();u.secret()}',
    'data/data.go': 'package users\nfunc Load(){}\nfunc secret(){}',
  });
  expect(r.target('u.Load')).toBe('data/data.go.Load');
  expect(r.edge('u.secret')?.resolution).toBe('UNRESOLVED');
});
it('reads go.mod including require blocks', async () => {
  const { modules } = await loadGoModules(
    [{ id: 'id', path: 'go.mod', sha: 'x', size: null, skipReason: null }],
    async () =>
      new Map([
        ['id', 'module example.org/app\nrequire (\n example.org/pkg v1.1.0\n)'],
      ]),
  );
  const r = await run(
    {
      'a.go': 'package main\nimport "example.org/pkg"\nfunc main(){pkg.Run()}',
    },
    modules,
  );
  expect(r.edge('pkg.Run')?.resolution).toBe('EXTERNAL');
});
it('supports nested modules', async () => {
  const r = await run(
    {
      'sub/app.go':
        'package main\nimport "other/data"\nfunc main(){users.Run()}',
      'sub/data/x.go': 'package users\nfunc Run(){}',
    },
    new Map([['sub', { name: 'other', requires: new Set<string>() }]]),
  );
  expect(r.target('users.Run')).toBe('sub/data/x.go.Run');
});
it('classifies stdlib and builtins and keeps missing packages visible', async () => {
  const r = await run({
    'm.go':
      'package main\nimport ("fmt"; "demo/missing")\nfunc main(){fmt.Println(len("a"));missing.Run()}',
  });
  for (const n of ['fmt', 'fmt.Println', 'len'])
    expect(r.edge(n)?.resolution).toBe('EXTERNAL');
  expect(r.edge('missing.Run')?.resolution).toBe('UNRESOLVED');
});
it('extracts receiver calls and grouped parameters', async () => {
  const r = await run({
    'x.go':
      'package x\ntype S struct{}\nfunc (s *S) Run(a,b int){s.Read()}\nfunc (s S) Read(){}',
  });
  expect(r.target('s.Read')).toBe('x.go.S.Read');
  expect(
    r.symbols.find((s) => s.name === 'Run')?.parameters.map((p) => p.name),
  ).toEqual(['a', 'b']);
});
it('tracks factory returns and instances', async () => {
  const r = await run({
    'x.go':
      'package x\ntype S struct{}\nfunc New() *S{return &S{}}\nfunc (s S) Read(){}\nfunc f(){a:=New();a.Read(); b:=S{};b.Read()}',
  });
  for (const n of ['a.Read', 'b.Read']) expect(r.target(n)).toBe('x.go.S.Read');
  expect(r.target('S')).toBe('x.go.S');
});
it('links an interface method to the declaration', async () => {
  const r = await run({
    'x.go':
      'package x\ntype Reader interface { Read() error }\nfunc f(r Reader){r.Read()}',
  });
  expect(r.target('r.Read')).toBe('x.go.Reader.Read');
});
it('resolves gin groups, middleware and imported handlers', async () => {
  const r = await run({
    'app.go':
      'package main\nimport (g "github.com/gin-gonic/gin"; "demo/api")\nfunc main(){r:=g.Default(); v:=r.Group("/v1",auth);v.GET("/users/:id",guard,api.Show)}',
    'api/h.go': 'package api\nfunc Show(){}',
  });
  expect(r.routes[0]).toMatchObject({
    framework: 'Gin',
    path: '/v1/users/:id',
    parameters: ['id'],
    handlerId: r.symbols.find((s) => s.name === 'Show')!.id,
    middleware: ['auth', 'guard'],
  });
});
it('recognizes Echo v4 without alias and orders middleware', async () => {
  const r = await run({
    'x.go':
      'package main\nimport "github.com/labstack/echo/v4"\nfunc create(){}\nfunc main(){e:=echo.New();e.POST("/u",create,auth)}',
  });
  expect(r.routes[0]).toMatchObject({
    framework: 'Echo',
    method: 'POST',
    handler: 'create',
    middleware: ['auth'],
  });
});
it('avoids arbitrary GET methods and guessed paths', async () => {
  const r = await run({
    'x.go':
      'package main\nimport "github.com/gin-gonic/gin"\nfunc main(){r:=gin.New(); r.GET(path,h);other.GET("/fake",h)}',
  });
  expect(r.routes.map((x) => x.path)).toEqual([null]);
});
it('does not use test-only declarations for production calls', async () => {
  const r = await run({
    'x.go': 'package x\nfunc f(){hidden()}',
    'x_test.go': 'package x\nfunc hidden(){}',
  });
  expect(r.edge('hidden')?.resolution).toBe('UNRESOLVED');
});
it('keeps duplicate definitions unresolved', async () => {
  const r = await run({
    'x.go': 'package x\nfunc f(){a()}\nfunc a(){}',
    'y.go': 'package x\nfunc a(){}',
  });
  expect(r.edge('a')?.resolution).toBe('UNRESOLVED');
});
it('preserves malformed file diagnostics', async () => {
  const r = await run({ 'x.go': 'package x\nfunc broken( {' });
  expect(r.parsed[0].diagnostics[0].severity).toBe('ERROR');
});
it('joins anonymous handlers and keeps credentials out of route middleware', async () => {
  const r = await run({
    'm.go':
      'package main\nimport "github.com/gin-gonic/gin"\nfunc main(){r:=gin.New();g:=r.Group("/v1",auth("example"));g.POST("admin",func(c *gin.Context){c.JSON(200,nil)})}',
  });
  expect(r.routes[0]).toMatchObject({
    handler: '<anonymous>',
    path: '/v1/admin',
    middleware: ['auth'],
  });
  expect(r.edge('c.JSON')?.sourceId).toBe(r.routes[0].handlerId);
  expect(r.edge('g.POST')?.resolution).toBe('EXTERNAL');
});
it('reads routes registered on typed Gin parameters', async () => {
  const r = await run({
    'm.go':
      'package main\nimport "github.com/gin-gonic/gin"\nfunc register(r *gin.Engine){r.GET("/ok",handle)}',
  });
  expect(r.routes[0].path).toBe('/ok');
});
