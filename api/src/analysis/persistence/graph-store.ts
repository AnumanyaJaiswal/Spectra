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
  const ids = files.map((f) => f.fileId);
  const keep = ids.length
    ? Prisma.sql`AND id NOT IN (${Prisma.join(ids.map((id) => Prisma.sql`${id}::uuid`))})`
    : Prisma.empty;
  await tx.$executeRaw`UPDATE repository_files SET ast_facts=NULL
    WHERE analysis_id=${analysisId}::uuid AND ast_facts IS NOT NULL ${keep}`;
  const facts: string[] = [];
  let bytes = 0;
  async function flush() {
    if (!facts.length) return;
    const count = await tx.$executeRaw`
      UPDATE repository_files f SET ast_facts=u.facts
      FROM jsonb_to_recordset(${'[' + facts.join(',') + ']'}::jsonb) AS u(id uuid,facts jsonb)
      WHERE f.analysis_id=${analysisId}::uuid AND f.id=u.id`;
    if (count !== facts.length) throw new Error('Snapshot file mismatch');
    facts.length = 0;
    bytes = 0;
  }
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
    const item = JSON.stringify({
      id: f.fileId,
      facts: {
        language: f.language,
        parser: f.parser,
        parserVersion: f.parserVersion,
        imports: f.imports,
        exports: f.exports,
        calls: f.calls,
        diagnostics: f.diagnostics,
        routes: f.routes ?? [],
      },
    });
    const length = Buffer.byteLength(item);
    if (facts.length >= size || bytes + length > 2 * 1024 * 1024) await flush();
    facts.push(item);
    bytes += length;
  }
  await flush();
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
