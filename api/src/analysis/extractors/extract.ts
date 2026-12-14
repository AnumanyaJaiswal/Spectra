// AST traverse karke symbols, function calls aur relationships collect karegi.

import * as ts from 'typescript';
import type {
  FileAnalysisResult,
  ExtractedSymbol,
} from '../types/analysis.types.js';
import { getSourceRange } from '../utils/source-location.util.js';
import { symbolFor } from './symbols.js';
import { readModule, linkModules } from './modules.js';

export function extract(
  sf: ts.SourceFile,
  r: FileAnalysisResult,
  root: ExtractedSymbol,
) {
  let count = 0;
  const stack: {
    node: ts.Node;
    parent: ExtractedSymbol;
    caller: ExtractedSymbol;
  }[] = [{ node: sf, parent: root, caller: root }];
  while (stack.length) {
    const entry = stack.pop()!;
    const { node: n, parent } = entry;
    count++;
    const s = symbolFor(n, parent, sf);
    const owner = s ?? parent;
    // A local variable owns its initializer structurally, but doesn't execute it.
    const caller =
      s &&
      ['FUNCTION', 'METHOD', 'CONSTRUCTOR', 'CLASS', 'NAMESPACE'].includes(
        s.kind,
      )
        ? s
        : entry.caller;
    if (s) {
      r.symbols.push(s);
      r.relationships.push({
        sourceId: parent.id,
        targetId: s.id,
        targetName: s.name,
        kind: 'CONTAINS',
        resolution: 'RESOLVED',
        range: s.range,
      });
    }
    const moduleCall = readModule(n, sf, r);
    if (ts.isHeritageClause(n)) {
      for (const type of n.types)
        r.relationships.push({
          sourceId: owner.id,
          targetId: null,
          targetName: type.expression.getText(sf),
          kind:
            n.token === ts.SyntaxKind.ExtendsKeyword ? 'EXTENDS' : 'IMPLEMENTS',
          resolution: 'UNRESOLVED',
          range: getSourceRange(sf, type),
        });
    }
    if (
      !moduleCall &&
      (ts.isCallExpression(n) || ts.isNewExpression(n)) &&
      !ts.isDecorator(n.parent)
    ) {
      const e = n.expression,
        expression = e.getText(sf),
        range = getSourceRange(sf, n);
      const args = n.arguments?.map((a) => a.getText(sf)) ?? [];
      if (ts.isCallExpression(n))
        r.calls.push({
          callerId: caller.id,
          calleeName: ts.isPropertyAccessExpression(e)
            ? e.name.text
            : expression,
          expression,
          arguments: args,
          range,
          isOptional: ts.isOptionalChain(n),
        });
      r.relationships.push({
        sourceId: caller.id,
        targetId: null,
        targetName: expression,
        kind: ts.isNewExpression(n) ? 'INSTANTIATES' : 'CALLS',
        resolution: 'UNRESOLVED',
        range,
        metadata: { arguments: args },
      });
    }
    const children: ts.Node[] = [];
    ts.forEachChild(n, (c) => {
      children.push(c);
    });
    for (let i = children.length - 1; i >= 0; i--)
      stack.push({ node: children[i], parent: owner, caller });
  }
  linkModules(r, root);
  return count;
}