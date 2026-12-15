// Framework imports, decorators aur URL parameters identify karegi.

import * as ts from 'typescript';

// Follow actual import bindings instead of assuming every .get() is HTTP.
function required(e: ts.Expression, module: string) {
  const arg = ts.isCallExpression(e) ? e.arguments[0] : undefined;
  return (
    ts.isCallExpression(e) &&
    ts.isIdentifier(e.expression) &&
    e.expression.text === 'require' &&
    !!arg &&
    ts.isStringLiteralLike(arg) &&
    arg.text === module
  );
}

export function imported(
  checker: ts.TypeChecker,
  e: ts.Expression,
  module: string,
): string | undefined {
  if (ts.isPropertyAccessExpression(e)) {
    const base = imported(checker, e.expression, module);
    return base === '*' || base === 'default' ? e.name.text : undefined;
  }
  if (required(e, module)) return 'default';
  if (!ts.isIdentifier(e)) return;
  const d = checker.getSymbolAtLocation(e)?.declarations?.[0];
  if (!d) return;
  if (
    ts.isImportSpecifier(d) ||
    ts.isImportClause(d) ||
    ts.isNamespaceImport(d)
  ) {
    const imp = d.parent;
    const statement = ts.isImportSpecifier(d)
      ? d.parent.parent.parent
      : ts.isNamespaceImport(d)
        ? d.parent.parent
        : imp;
    if (
      !ts.isImportDeclaration(statement) ||
      !ts.isStringLiteral(statement.moduleSpecifier) ||
      statement.moduleSpecifier.text !== module ||
      statement.importClause?.isTypeOnly
    )
      return;
    if (ts.isImportSpecifier(d))
      return d.isTypeOnly ? undefined : (d.propertyName ?? d.name).text;
    return ts.isNamespaceImport(d) ? '*' : 'default';
  }
  if (
    ts.isVariableDeclaration(d) &&
    d.initializer &&
    required(d.initializer, module)
  )
    return 'default';
  if (ts.isBindingElement(d)) {
    const v = d.parent.parent;
    if (
      ts.isVariableDeclaration(v) &&
      v.initializer &&
      required(v.initializer, module)
    )
      return (d.propertyName ?? d.name).getText();
  }
}

export function decorators(checker: ts.TypeChecker, n: ts.Node) {
  const list = ts.canHaveDecorators(n) ? (ts.getDecorators(n) ?? []) : [];
  return list.flatMap((d) => {
    const e = d.expression;
    if (!ts.isCallExpression(e)) return [];
    const name = imported(checker, e.expression, '@nestjs/common');
    return name ? [{ name, arg: e.arguments[0] }] : [];
  });
}

export function literal(e: ts.Expression | undefined): string | null {
  return e && ts.isStringLiteralLike(e) ? e.text : null;
}
export function join(prefix: string | null, leaf: string | null) {
  if (prefix === null || leaf === null) return null;
  return (
    '/' +
    [prefix, leaf]
      .map((p) => p.replace(/^\/+|\/+$/g, ''))
      .filter(Boolean)
      .join('/')
  );
}
export function params(path: string | null) {
  return [
    ...new Set(
      Array.from((path ?? '').matchAll(/:([A-Za-z_$][\w$]*)/g), (m) => m[1]),
    ),
  ];
}
