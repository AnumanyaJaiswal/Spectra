// Classes, functions, methods, variables, parameters aur decorators identify karegi.

import * as ts from 'typescript';
import { randomUUID } from 'node:crypto';
import type { ExtractedSymbol } from '../types/analysis.types.js';
import { getSourceRange } from '../utils/source-location.util.js';

export function has(n: ts.Node, k: ts.SyntaxKind) {
  return (
    ts.canHaveModifiers(n) && !!ts.getModifiers(n)?.some((m) => m.kind === k)
  );
}
 
// kind() TypeScript node ko Prisma ke SymbolKind se match karta hai.
function kind(n: ts.Node): ExtractedSymbol['kind'] | undefined {
  if (ts.isClassDeclaration(n) || ts.isClassExpression(n)) return 'CLASS';
  if (
    ts.isFunctionDeclaration(n) ||
    ts.isFunctionExpression(n) ||
    ts.isArrowFunction(n)
  )
    return 'FUNCTION';
  if (
    ts.isMethodDeclaration(n) ||
    ts.isMethodSignature(n) ||
    ts.isGetAccessor(n) ||
    ts.isSetAccessor(n)
  )
    return 'METHOD';
  if (ts.isConstructorDeclaration(n)) return 'CONSTRUCTOR';
  if (ts.isInterfaceDeclaration(n)) return 'INTERFACE';
  if (ts.isEnumDeclaration(n)) return 'ENUM';
  if (ts.isTypeAliasDeclaration(n)) return 'TYPE_ALIAS';
  if (ts.isModuleDeclaration(n)) return 'NAMESPACE';
  if (ts.isPropertyDeclaration(n) || ts.isPropertySignature(n))
    return 'PROPERTY';
  if (ts.isVariableDeclaration(n))
    return n.parent.flags & ts.NodeFlags.Const ? 'CONSTANT' : 'VARIABLE';
}

// symbolFor() ko extract.ts har AST node par call karta hai. Ye declaration ka naam, kind, position, parent aur signature nikaalta hai.
export function symbolFor(
  n: ts.Node,
  parent: ExtractedSymbol,
  sf: ts.SourceFile,
): ExtractedSymbol | undefined {
  const k = kind(n);
  if (!k) return;
  const binding = ts.isVariableDeclaration(n) || ts.isPropertyDeclaration(n);
  const init = binding ? n.initializer : undefined;
  const value =
    init &&
    (ts.isArrowFunction(init) ||
      ts.isFunctionExpression(init) ||
      ts.isClassExpression(init))
      ? init
      : n;
  // A directly assigned function/class belongs to its binding. Avoid a second symbol.
  if (
    (ts.isVariableDeclaration(n.parent) ||
      ts.isPropertyDeclaration(n.parent)) &&
    n.parent.initializer === n
  )
    return;
  const statement =
    ts.isVariableDeclaration(n) &&
    ts.isVariableDeclarationList(n.parent) &&
    ts.isVariableStatement(n.parent.parent)
      ? n.parent.parent
      : n;
  const range = getSourceRange(sf, n);
  const name = ts.isConstructorDeclaration(n)
    ? 'constructor'
    : (n as ts.NamedDeclaration).name?.getText(sf) ||
      (has(n, ts.SyntaxKind.DefaultKeyword)
        ? 'default'
        : `<anonymous@${range.start.line}:${range.start.column}>`);
  const signature = ts.isFunctionLike(value) ? value : undefined;
  const decorators = ts.canHaveDecorators(n) ? (ts.getDecorators(n) ?? []) : [];
  return {
    id: randomUUID(),
    fileId: parent.fileId,
    parentId: parent.id,
    name,
    qualifiedName: parent.qualifiedName + '.' + name,
    kind: kind(value) ?? k,
    range,
    parameters:
      signature?.parameters.map((p) => ({
        name: p.name.getText(sf),
        type: p.type?.getText(sf) ?? null,
        optional: !!p.questionToken || !!p.initializer,
        defaultValue: p.initializer?.getText(sf) ?? null,
        isRest: !!p.dotDotDotToken,
      })) ?? [],
    returnType: signature?.type?.getText(sf) ?? null,
    isExported: has(statement, ts.SyntaxKind.ExportKeyword),
    isAsync: has(value, ts.SyntaxKind.AsyncKeyword),
    isStatic: has(n, ts.SyntaxKind.StaticKeyword),
    decorators: decorators.map((d) => {
      const e = d.expression;
      const call = ts.isCallExpression(e) ? e : undefined;
      return {
        name: (call?.expression ?? e).getText(sf),
        arguments: call?.arguments.map((a) => a.getText(sf)) ?? [],
        range: getSourceRange(sf, d),
      };
    }),
    metadata: {
      isDefault: has(statement, ts.SyntaxKind.DefaultKeyword),
      declaredType: binding ? n.type?.getText(sf) : undefined,
    },
  };
}