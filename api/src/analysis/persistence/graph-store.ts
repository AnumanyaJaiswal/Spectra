// Analysis ke symbols aur relationships ko database mein transaction ke andar replace karne ke liye.
import { Prisma } from '../../generated/prisma/client.js';
import type { FileAnalysisResult } from '../types/analysis.types.js';
import { ANALYSIS_LIMITS } from '../constants/analysis.constants.js';

function json(value: unknown): Prisma.InputJsonValue {
  return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
}

// Only call inside the transaction that owns the current run.
export async function replaceGraph(
  tx: Prisma.TransactionClient,
  analysisId: string,
  files: FileAnalysisResult[],
) {
  const size = ANALYSIS_LIMITS.DATABASE_BATCH_SIZE;
  await tx.codeRelationship.deleteMany({ where: { analysisId } });
  await tx.codeSymbol.deleteMany({ where: { analysisId } });
  await tx.repositoryFile.updateMany({
    where: { analysisId },
    data: { astFacts: Prisma.DbNull },
  });
  const symbols: Prisma.CodeSymbolCreateManyInput[] = [];
  const edges: Prisma.CodeRelationshipCreateManyInput[] = [];
  for (const f of files) {
    if (f.analysisId !== analysisId) throw new Error('Mixed snapshots');
    // Step 4 emits a parent before its children.
    for (const s of f.symbols) {
      const { range, parameters, decorators, metadata, ...fields } = s;
      symbols.push({
        ...fields,
        analysisId,
        startLine: range.start.line,
        startColumn: range.start.column,
        endLine: range.end.line,
        endColumn: range.end.column,
        parameters: json(parameters),
        decorators: json(decorators),
        metadata: json(metadata ?? {}),
      });
    }
    for (const e of f.relationships) {
      const { range, metadata, ...fields } = e;
      edges.push({
        ...fields,
        analysisId,
        line: range?.start.line,
        column: range?.start.column,
        metadata: json({ ...metadata, range }),
      });
    }
    await tx.repositoryFile.update({
      where: { analysisId_id: { analysisId, id: f.fileId } },
      data: {
        astFacts: json({
          language: f.language,
          parser: f.parser,
          parserVersion: f.parserVersion,
          imports: f.imports,
          exports: f.exports,
          calls: f.calls,
          diagnostics: f.diagnostics,
          routes: f.routes ?? [],
        }),
      },
    });
  }
  for (let i = 0; i < symbols.length; i += size)
    await tx.codeSymbol.createMany({ data: symbols.slice(i, i + size) });
  // All files' symbols must exist before cross-file edges are inserted.
  for (let i = 0; i < edges.length; i += size)
    await tx.codeRelationship.createMany({ data: edges.slice(i, i + size) });
  return {
    symbols: symbols.length,
    relationships: edges.length,
    resolved: edges.filter((e) => e.resolution === 'RESOLVED').length,
    unresolved: edges.filter((e) => e.resolution === 'UNRESOLVED').length,
    external: edges.filter((e) => e.resolution === 'EXTERNAL').length,
  };
}
