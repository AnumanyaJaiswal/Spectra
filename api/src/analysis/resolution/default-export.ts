// Complex default exports handle karegi.

import * as ts from 'typescript';
import { randomUUID } from 'node:crypto';
import type {
  FileAnalysisResult,
  ExtractedSymbol,
} from '../types/analysis.types.js';
import { getSourceRange } from '../utils/source-location.util.js';

// An expression has no named declaration. Model its exported value explicitly.
export function indexDefaultValue(
  sf: ts.SourceFile,
  result: FileAnalysisResult,
) {
  for (const stmt of sf.statements) {
    if (!ts.isExportAssignment(stmt) || stmt.isExportEquals) continue;
    let e = stmt.expression;
    while (
      ts.isParenthesizedExpression(e) ||
      ts.isAsExpression(e) ||
      ts.isSatisfiesExpression(e) ||
      ts.isTypeAssertionExpression(e)
    )
      e = e.expression;
    if (!ts.isObjectLiteralExpression(e) && !ts.isCallExpression(e)) continue;
    const range = getSourceRange(sf, stmt);
    const edge = result.relationships.find(
      (r) =>
        r.kind === 'EXPORTS' &&
        r.resolution === 'UNRESOLVED' &&
        r.range?.start.line === range.start.line &&
        r.range.start.column === range.start.column,
    );
    if (!edge) continue;
    const root = result.symbols[0];
    const details = ts.isObjectLiteralExpression(e)
      ? {
          form: 'OBJECT',
          keys: e.properties.flatMap((p) =>
            p.name ? [p.name.getText(sf)] : [],
          ),
          hasSpread: e.properties.some(ts.isSpreadAssignment),
        }
      : { form: 'CALL_RESULT', factory: e.expression.getText(sf) };
    const value: ExtractedSymbol = {
      id: randomUUID(),
      fileId: result.fileId,
      parentId: root.id,
      kind: 'CONSTANT',
      name: 'default',
      qualifiedName: result.path + '.default',
      range,
      parameters: [],
      returnType: null,
      isExported: true,
      isAsync: false,
      isStatic: false,
      decorators: [],
      metadata: { synthetic: true, isDefault: true, ...details },
    };
    result.symbols.push(value);
    result.relationships.push({
      sourceId: root.id,
      targetId: value.id,
      targetName: 'default',
      kind: 'CONTAINS',
      resolution: 'RESOLVED',
      range,
    });
    edge.targetName = 'default';
    edge.targetId = value.id;
    edge.resolution = 'RESOLVED';
    edge.metadata = { ...edge.metadata, defaultValue: details.form };
  }
}