import { detectRoutes } from '../routes/detect.js';
// Pehle parser ne identify kiya tha ki kaun sa function call ho raha hai, kaun si file import ho rahi hai. Ab ye code pata lagata hai ki actually woh function ya class repository mein kahan defined hai.

import { assetKind } from './import-policy.js';
import { indexDefaultValue } from './default-export.js';
import * as ts from 'typescript';
import type {
  ExtractedSymbol,
  FileAnalysisResult,
  SourceRange,
  SourceFileInput,
} from '../types/analysis.types.js';
import { getSourceRange } from '../utils/source-location.util.js';
import {
  repositoryProgram,
  type ResolutionOptions,
} from './repository-program.js';

function key(r: SourceRange) {
  return [r.start.line, r.start.column, r.end.line, r.end.column].join(':');
}

export function resolveRepository(
  inputs: SourceFileInput[],
  results: FileAnalysisResult[],
  options: ResolutionOptions,
) {
  const { sources, checker, lookup, root } = repositoryProgram(inputs, options);
  const index = new Map<string, ExtractedSymbol>();
  const roots = new Map<string, ExtractedSymbol>();
  for (const r of results) {
    const name = root + '/' + r.path;
    indexDefaultValue(sources.get(name)!, r);
    roots.set(name, r.symbols[0]);
    for (const s of r.symbols.slice(1)) index.set(name + '#' + key(s.range), s);
  }
  function declaration(node: ts.Node): ExtractedSymbol | undefined {
    const sf = node.getSourceFile();
    if (ts.isSourceFile(node)) return roots.get(sf.fileName);
    const direct = index.get(sf.fileName + '#' + key(getSourceRange(sf, node)));
    if (direct) return direct;
    if (
      ts.isArrowFunction(node) ||
      ts.isFunctionExpression(node) ||
      ts.isClassExpression(node)
    ) {
      if (
        ts.isVariableDeclaration(node.parent) ||
        ts.isPropertyDeclaration(node.parent)
      )
        return declaration(node.parent);
    }
    return undefined;
  }
  function target(symbol: ts.Symbol | undefined): ExtractedSymbol | undefined {
    if (!symbol) return;
    const actual =
      symbol.flags & ts.SymbolFlags.Alias
        ? checker.getAliasedSymbol(symbol)
        : symbol;
    const ds = actual.declarations ?? [];
    if (ds.length === 1) return declaration(ds[0]);
    const concrete = ds.filter(
      (d) => ts.isFunctionLike(d) && 'body' in d && d.body,
    );
    if (concrete.length === 1) return declaration(concrete[0]);
    return;
  }
  for (const r of results) {
    const sf = sources.get(root + '/' + r.path)!;
    const nodes = new Map<string, ts.Node>();
    const stack: ts.Node[] = [sf];
    while (stack.length) {
      const n = stack.pop()!;
      if (
        ts.isCallExpression(n) ||
        ts.isNewExpression(n) ||
        ts.isExpressionWithTypeArguments(n) ||
        ts.isExportSpecifier(n) ||
        ts.isExportAssignment(n)
      )
        nodes.set(key(getSourceRange(sf, n)), n);
      ts.forEachChild(n, (c) => {
        stack.push(c);
      });
    }
    for (const edge of r.relationships) {
      if (!edge.range || edge.resolution !== 'UNRESOLVED') continue;
      const node = nodes.get(key(edge.range));
      let hit: ExtractedSymbol | undefined;
      const spec =
        edge.kind === 'IMPORTS'
          ? edge.targetName
          : edge.metadata?.moduleSpecifier;
      if (typeof spec === 'string') {
        const { file, external } = lookup(spec, sf.fileName);
        if (external) {
          edge.resolution = 'EXTERNAL';
          continue;
        }
        if (!file) {
          const category = assetKind(spec);
          if (category) {
            edge.resolution = 'INFERRED';
            edge.metadata = {
              ...edge.metadata,
              classification: 'ASSET',
              assetKind: category,
              specifier: spec,
            };
          }
          continue;
        }
        if (edge.kind === 'IMPORTS' || edge.targetName === '*')
          hit = roots.get(file.fileName);
        else {
          const mod = checker.getSymbolAtLocation(file);
          if (mod)
            hit = target(
              checker
                .getExportsOfModule(mod)
                .find((s) => s.name === edge.targetName),
            );
        }
      } else if (node) {
        if (ts.isExportSpecifier(node))
          hit = target(checker.getExportSpecifierLocalTargetSymbol(node));
        else if (ts.isExportAssignment(node))
          hit = target(checker.getSymbolAtLocation(node.expression));
        else if (ts.isExpressionWithTypeArguments(node))
          hit = target(checker.getSymbolAtLocation(node.expression));
        else if (ts.isCallExpression(node) || ts.isNewExpression(node)) {
          const e = node.expression;
          const symbol = checker.getSymbolAtLocation(
            ts.isPropertyAccessExpression(e) ? e.name : e,
          );
          const direct = target(symbol);
          if (
            ts.isNewExpression(node) ||
            e.kind === ts.SyntaxKind.SuperKeyword
          ) {
            const cls = target(checker.getTypeAtLocation(e).getSymbol());
            hit =
              direct?.kind === 'CLASS'
                ? direct
                : cls?.kind === 'CLASS'
                  ? cls
                  : undefined;
          } else {
            const d = checker.getResolvedSignature(node)?.declaration;
            const impl = d && declaration(d);
            hit = [direct, impl].find(
              (s) => s && ['FUNCTION', 'METHOD'].includes(s.kind),
            );
          }
        }
      }
      if (hit) {
        edge.targetId = hit.id;
        edge.resolution = 'RESOLVED';
      }
    }
  }
  detectRoutes(results, sources, root, checker, declaration, target);
}
