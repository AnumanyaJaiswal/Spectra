import { it, expect } from 'vitest';
import { AnalysisService } from '../analysis.service.js';
import { ParserRegistryService } from '../parsers/parser-registry.service.js';
import { TypeScriptParser } from '../parsers/typescript.parser.js';
const registry = new ParserRegistryService();
registry.register(new TypeScriptParser());
const analyzer = new AnalysisService(registry);
async function run(content: string, other: Record<string, string> = {}) {
  const { parsed } = await analyzer.analyzeRepository(
    Object.entries({ 'main.ts': content, ...other }).map(([path, content]) => ({
      fileId: path,
      analysisId: 'a',
      sha: path,
      path,
      content,
    })),
  );
  return { parsed, routes: parsed.flatMap((f) => f.routes ?? []) };
}
it('links aliased Nest handlers, params and real service methods', async () => {
  const { parsed, routes } = await run(
    `import {Controller as C,Get as Read,Param} from '@nestjs/common';
 import {Repo} from './repo';
 @C('/users/') class Users{constructor(private repo:Repo){} @Read(':id') find(@Param('id') id:string){return this.repo.load(id)}}`,
    { 'repo.ts': 'export class Repo{load(id:string){return id}}' },
  );
  expect(routes).toMatchObject([
    {
      framework: 'NestJS',
      controller: 'Users',
      method: 'GET',
      path: '/users/:id',
      parameters: ['id'],
      decorators: ['Controller', 'Get', 'Param'],
    },
  ]);
  const link = parsed[0].relationships.find(
    (e) => e.kind === 'CALLS' && e.sourceId === routes[0].handlerId,
  );
  expect(link?.targetId).toBe(
    parsed[1].symbols.find((s) => s.name === 'load')!.id,
  );
});
it('handles options, arrays and no-argument decorators', async () => {
  const { routes } = await run(
    "import * as N from '@nestjs/common'; @N.Controller({path:['x','y']}) class C{@N.Post() create(){}}",
  );
  expect(routes.map((r) => r.path)).toEqual(['/x', '/y']);
});
it('ignores unrelated decorators and get calls', async () => {
  expect(
    (
      await run(
        "import {Get, Controller} from 'other'; @Controller() class A{@Get() f(){}} const app=new Map(); app.get('/x',f)",
      )
    ).routes,
  ).toEqual([]);
});
it('handles mounted ESM routers and imported handlers', async () => {
  const { routes } = await run(
    "import express from 'express'; import r from './routes'; const app=express();app.use('/api',r)",
    {
      'routes.ts':
        "import {Router} from 'express';import {show} from './users'; const router=Router();router.get('/users/:id',auth,show);export default router",
      'users.ts': 'export function show(){}',
    },
  );
  expect(routes).toMatchObject([
    {
      path: '/api/users/:id',
      scope: 'APP',
      handler: 'users.ts.show',
      middleware: ['auth'],
    },
  ]);
});
it('handles CommonJS, inline arrows and chained methods', async () => {
  const { routes } = await run(
    "const express=require('express');const app=express();app.route('/x').get(()=>read()).post(()=>write());app.get('env')",
  );
  expect(routes.map((r) => r.method).sort()).toEqual(['GET', 'POST']);
  expect(routes.every((r) => r.handlerId && r.path === '/x')).toBe(true);
});
it('distinguishes unknown paths and unmounted routes', async () => {
  const { routes } = await run(
    "import {Router} from 'express'; const r=Router();r.get(PATH,fn);r.delete('/a/:id',fn)",
  );
  expect(routes).toMatchObject([
    { path: null, scope: 'DYNAMIC' },
    { path: '/a/:id', scope: 'ROUTER' },
  ]);
});
it('uses symbol identity to avoid shadowed receivers', async () => {
  const { routes } = await run(
    "import express from 'express'; const app=express();function f(app:any){app.get('/fake',x)} app.patch('/real',()=>{})",
  );
  expect(routes.map((r) => r.path)).toEqual(['/real']);
});
it('preserves multiple prefixes and nested routers', async () => {
  const { routes } = await run(
    "import e from 'express'; const app=e(),r=e.Router(),s=e.Router();app.use('/v1',r);app.use('/v2',r);r.use('/a',s);s.put('/b',()=>{})",
  );
  expect(routes.map((r) => r.path).sort()).toEqual(['/v1/a/b', '/v2/a/b']);
});
