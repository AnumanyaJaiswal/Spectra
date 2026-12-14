// 	Imports, exports aur external module dependencies extract karegi.

import * as ts from 'typescript';
import type {
  FileAnalysisResult,
  ImportBinding,
  ExtractedSymbol,
} from '../types/analysis.types.js';
import { getSourceRange } from '../utils/source-location.util.js';

export function readModule(
  n: ts.Node,
  sf: ts.SourceFile,
  r: FileAnalysisResult,
) {
  if (ts.isImportDeclaration(n) && ts.isStringLiteral(n.moduleSpecifier)) {
    const c = n.importClause,
      b = c?.namedBindings,
      isTypeOnly = !!c?.isTypeOnly;
    const bindings: ImportBinding[] = [];
    if (c?.name)
      bindings.push({
        importedName: 'default',
        localName: c.name.text,
        isTypeOnly,
      });
    if (b && ts.isNamespaceImport(b))
      bindings.push({ importedName: '*', localName: b.name.text, isTypeOnly });
    if (b && ts.isNamedImports(b))
      for (const s of b.elements)
        bindings.push({
          importedName: (s.propertyName ?? s.name).text,
          localName: s.name.text,
          isTypeOnly: isTypeOnly || s.isTypeOnly,
        });
    r.imports.push({
      moduleSpecifier: n.moduleSpecifier.text,
      bindings,
      isTypeOnly,
      isDynamic: false,
      range: getSourceRange(sf, n),
    });
  }
  if (
    ts.isCallExpression(n) &&
    (n.expression.kind === ts.SyntaxKind.ImportKeyword ||
      (ts.isIdentifier(n.expression) && n.expression.text === 'require'))
  ) {
    const arg = n.arguments[0];
    if (arg && ts.isStringLiteralLike(arg)) {
      const p = n.parent;
      const bindings: ImportBinding[] = [];
      if (ts.isVariableDeclaration(p) && p.initializer === n) {
        if (ts.isIdentifier(p.name))
          bindings.push({
            importedName: '*',
            localName: p.name.text,
            isTypeOnly: false,
          });
        if (ts.isObjectBindingPattern(p.name))
          for (const e of p.name.elements)
            bindings.push({
              importedName: (e.propertyName ?? e.name).getText(sf),
              localName: e.name.getText(sf),
              isTypeOnly: false,
            });
      }
      r.imports.push({
        moduleSpecifier: arg.text,
        bindings,
        isTypeOnly: false,
        isDynamic: n.expression.kind === ts.SyntaxKind.ImportKeyword,
        range: getSourceRange(sf, n),
      });
      return true;
    }
  }
  if (ts.isExportDeclaration(n)) {
    const moduleSpecifier =
      n.moduleSpecifier && ts.isStringLiteral(n.moduleSpecifier)
        ? n.moduleSpecifier.text
        : null;
    const c = n.exportClause;
    if (c && ts.isNamedExports(c)) {
      for (const s of c.elements)
        r.exports.push({
          name: (s.propertyName ?? s.name).text,
          exportedName: s.name.text,
          isDefault: s.name.text === 'default',
          isTypeOnly: n.isTypeOnly || s.isTypeOnly,
          moduleSpecifier,
          range: getSourceRange(sf, s),
        });
    } else
      r.exports.push({
        name: '*',
        exportedName: c?.name.text ?? '*',
        isDefault: false,
        isTypeOnly: n.isTypeOnly,
        moduleSpecifier,
        range: getSourceRange(sf, n),
      });
  }
  if (
    ts.isBinaryExpression(n) &&
    n.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
    ts.isPropertyAccessExpression(n.left)
  ) {
    const left = n.left;
    const base = left.expression.getText(sf);
    const whole = base === 'module' && left.name.text === 'exports';
    if (whole || base === 'exports' || base === 'module.exports') {
      r.exports.push({
        name: n.right.getText(sf),
        exportedName: whole ? 'module.exports' : left.name.text,
        isDefault: false,
        isTypeOnly: false,
        moduleSpecifier: null,
        range: getSourceRange(sf, n),
      });
    }
  }
  if (ts.isExportAssignment(n)) {
    r.exports.push({
      name: n.expression.getText(sf),
      exportedName: n.isExportEquals ? 'export=' : 'default',
      isDefault: !n.isExportEquals,
      isTypeOnly: false,
      moduleSpecifier: null,
      range: getSourceRange(sf, n),
    });
  }
  return false;
}

export function linkModules(r: FileAnalysisResult, root: ExtractedSymbol) {
  const locals = new Map<string, ExtractedSymbol>();
  for (const s of r.symbols) {
    if (s.parentId !== root.id) continue;
    locals.set(s.name, s);
    if (s.isExported) {
      const isDefault = s.metadata?.isDefault === true;
      r.exports.push({
        name: s.name,
        exportedName: isDefault ? 'default' : s.name,
        isDefault,
        isTypeOnly: s.kind === 'TYPE_ALIAS' || s.kind === 'INTERFACE',
        moduleSpecifier: null,
        range: s.range,
      });
    }
  }
  for (const i of r.imports)
    r.relationships.push({
      sourceId: root.id,
      targetId: null,
      targetName: i.moduleSpecifier,
      kind: 'IMPORTS',
      resolution: 'UNRESOLVED',
      range: i.range,
    });
  for (const e of r.exports) {
    const local = e.moduleSpecifier === null ? locals.get(e.name) : undefined;
    if (local) local.isExported = true;
    r.relationships.push({
      sourceId: root.id,
      targetId: local?.id ?? null,
      targetName: e.name,
      kind: 'EXPORTS',
      resolution: local ? 'RESOLVED' : 'UNRESOLVED',
      range: e.range,
      metadata: {
        exportedName: e.exportedName,
        moduleSpecifier: e.moduleSpecifier,
      },
    });
  }
}