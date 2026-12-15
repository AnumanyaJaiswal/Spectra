// 	NestJS aur Express ki API routes extract karegi.

import * as ts from 'typescript';
import type {
  ExtractedSymbol,
  FileAnalysisResult,
  RouteFact,
} from '../types/analysis.types.js';
import { decorators, imported, join, literal, params } from './framework.js';

const verbs = new Set([
  'GET',
  'POST',
  'PUT',
  'PATCH',
  'DELETE',
  'OPTIONS',
  'HEAD',
  'ALL',
  'SEARCH',
]);
function nestPaths(e?: ts.Expression): (string | null)[] {
  if (!e) return [''];
  if (ts.isObjectLiteralExpression(e)) {
    const p = e.properties.find(
      (x) =>
        ts.isPropertyAssignment(x) &&
        x.name.getText().replace(/['"]/g, '') === 'path',
    );
    return p && ts.isPropertyAssignment(p) ? nestPaths(p.initializer) : [null];
  }
  return ts.isArrayLiteralExpression(e)
    ? e.elements.map(literal)
    : [literal(e)];
}

export function detectRoutes(
  results: FileAnalysisResult[],
  sources: Map<string, ts.SourceFile>,
  root: string,
  checker: ts.TypeChecker,
  declaration: (n: ts.Node) => ExtractedSymbol | undefined,
  target: (s: ts.Symbol | undefined) => ExtractedSymbol | undefined,
) {
  const sym = (n: ts.Node) => {
    const s = checker.getSymbolAtLocation(n);
    return s && s.flags & ts.SymbolFlags.Alias
      ? checker.getAliasedSymbol(s)
      : s;
  };
  const apps = new Set<ts.Symbol>(),
    routers = new Set<ts.Symbol>();
  const calls: { call: ts.CallExpression; r: FileAnalysisResult }[] = [];
  const mounts = new Map<
    ts.Symbol,
    { parent: ts.Symbol; prefix: string | null }[]
  >();
  let total = 0;
  function add(r: FileAnalysisResult, fact: RouteFact) {
    if (++total > 10000) throw new Error('Route limit exceeded (10000)');
    (r.routes ??= []).push(fact);
  }
  for (const r of results) {
    r.routes = [];
    const sf = sources.get(root + '/' + r.path)!;
    const stack: ts.Node[] = [sf];
    while (stack.length) {
      const n = stack.pop()!;
      ts.forEachChild(n, (c) => {
        stack.push(c);
      });
      if (ts.isClassDeclaration(n)) {
        const cls = decorators(checker, n);
        const controller = cls.find((d) => d.name === 'Controller');
        if (!controller) continue;
        for (const m of n.members) {
          if (!ts.isMethodDeclaration(m) || !m.body) continue;
          const ds = decorators(checker, m),
            handler = declaration(m);
          for (const d of ds) {
            const method = d.name.toUpperCase();
            if (!verbs.has(method)) continue;
            for (const prefix of nestPaths(controller.arg))
              for (const local of nestPaths(d.arg)) {
                const path = join(prefix, local);
                add(r, {
                  framework: 'NestJS',
                  method,
                  path,
                  scope: path === null ? 'DYNAMIC' : 'CONTROLLER',
                  parameters: params(path),
                  controller: n.name?.text ?? 'default',
                  handlerId: handler?.id ?? null,
                  handler: handler?.qualifiedName ?? m.name.getText(),
                  line: sf.getLineAndCharacterOfPosition(m.getStart()).line + 1,
                  middleware: [],
                  decorators: [
                    ...cls,
                    ...ds,
                    ...m.parameters.flatMap((p) => decorators(checker, p)),
                  ].map((x) => x.name),
                });
              }
          }
        }
      }
      if (
        ts.isVariableDeclaration(n) &&
        ts.isIdentifier(n.name) &&
        n.initializer &&
        ts.isCallExpression(n.initializer)
      ) {
        const id = sym(n.name);
        if (!id) continue;
        const factory = imported(checker, n.initializer.expression, 'express');
        if (factory === 'default' || factory === '*') apps.add(id);
        if (factory === 'Router') routers.add(id);
      }
      if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression))
        calls.push({ call: n, r });
    }
  }
  calls.sort((a, b) => a.call.expression.getEnd() - b.call.expression.getEnd());
  // Gather mounts first, including routers imported from another ES module.
  for (const { call } of calls) {
    const e = call.expression as ts.PropertyAccessExpression;
    if (e.name.text !== 'use') continue;
    const parent = sym(e.expression);
    if (!parent || (!apps.has(parent) && !routers.has(parent))) continue;
    const args = call.arguments;
    for (let i = 0; i < args.length; i++) {
      const child = sym(args[i]);
      if (!child || !routers.has(child)) continue;
      const list = mounts.get(child) ?? [];
      list.push({ parent, prefix: i === 0 ? '' : literal(args[0]) });
      mounts.set(child, list);
    }
  }
  function bases(start: ts.Symbol) {
    const result: { prefix: string | null; app: boolean }[] = [];
    const pending = [
      { id: start, prefix: '' as string | null, seen: new Set<ts.Symbol>() },
    ];
    let visits = 0;
    while (pending.length) {
      const { id, prefix, seen } = pending.pop()!;
      if (++visits > 256 || seen.size > 32)
        throw new Error('Express mount expansion limit exceeded');
      if (seen.has(id)) {
        result.push({ prefix: null, app: false });
        continue;
      }
      const parents = mounts.get(id);
      if (!parents) {
        result.push({ prefix, app: apps.has(id) });
        continue;
      }
      for (const p of parents)
        pending.push({
          id: p.parent,
          prefix: join(p.prefix, prefix),
          seen: new Set([...seen, id]),
        });
    }
    return result;
  }
  for (const { call, r } of calls) {
    const e = call.expression as ts.PropertyAccessExpression;
    const method = e.name.text.toUpperCase();
    if (!verbs.has(method) || e.name.text !== method.toLowerCase()) continue;
    let receiver = e.expression;
    // app.route('/x').get(a).post(b)
    while (
      ts.isCallExpression(receiver) &&
      ts.isPropertyAccessExpression(receiver.expression) &&
      verbs.has(receiver.expression.name.text.toUpperCase())
    )
      receiver = receiver.expression.expression;
    const chain =
      ts.isCallExpression(receiver) &&
      ts.isPropertyAccessExpression(receiver.expression) &&
      receiver.expression.name.text === 'route'
        ? receiver
        : undefined;
    const obj = chain
      ? (chain.expression as ts.PropertyAccessExpression).expression
      : receiver;
    const owner = sym(obj);
    if (!owner || (!apps.has(owner) && !routers.has(owner))) continue;
    const handlers = call.arguments.slice(chain ? 0 : 1);
    const last = handlers.at(-1);
    if (!last) continue;
    const pathArg = chain ? chain.arguments[0] : call.arguments[0];
    const paths =
      pathArg && ts.isArrayLiteralExpression(pathArg)
        ? pathArg.elements.map(literal)
        : [literal(pathArg)];
    const h =
      ts.isArrowFunction(last) || ts.isFunctionExpression(last)
        ? declaration(last)
        : target(sym(last));
    const name = (x: ts.Expression) =>
      ts.isIdentifier(x) || ts.isPropertyAccessExpression(x)
        ? x.getText().slice(0, 160)
        : '<expression>';
    const sf = call.getSourceFile();
    for (const base of bases(owner))
      for (const local of paths) {
        const path = join(base.prefix, local);
        add(r, {
          framework: 'Express',
          method,
          path,
          scope: path === null ? 'DYNAMIC' : base.app ? 'APP' : 'ROUTER',
          parameters: params(path),
          controller: null,
          handlerId: h?.id ?? null,
          handler: h?.qualifiedName ?? name(last),
          line: sf.getLineAndCharacterOfPosition(e.name.getStart()).line + 1,
          middleware: handlers.slice(0, -1).map(name),
          decorators: [],
        });
      }
  }
  for (const r of results) r.routes?.sort((a, b) => a.line - b.line);
}
