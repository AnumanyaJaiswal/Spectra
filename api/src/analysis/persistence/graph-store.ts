import { randomUUID } from 'node:crypto';
import { Prisma } from '../../generated/prisma/client.js';
import type { FileAnalysisResult } from '../types/analysis.types.js';

// Prepare JSON before acquiring a connection. One parameter per chunk, not per column.
const MAX_BYTES = 2 * 1024 * 1024;
const MAX_ROWS = 5000;
class Batches {
  readonly payloads: string[] = [];
  count = 0;
  private pending: string[] = [];
  private bytes = 2;
  add(row: unknown) {
    const item = JSON.stringify(row);
    const length = Buffer.byteLength(item);
    if (this.pending.length >= MAX_ROWS || this.bytes + length + 1 > MAX_BYTES)
      this.flush();
    this.pending.push(item);
    this.bytes += length + 1;
    this.count++;
  }
  flush() {
    if (!this.pending.length) return;
    this.payloads.push('[' + this.pending.join(',') + ']');
    this.pending = [];
    this.bytes = 2;
  }
}
export function prepareGraph(analysisId: string, files: FileAnalysisResult[]) {
  const facts = new Batches(),
    symbols = new Batches(),
    edges = new Batches();
  let resolved = 0,
    unresolved = 0,
    external = 0;
  const fileIds: string[] = [];
  for (const f of files) {
    if (f.analysisId !== analysisId) throw new Error('Mixed snapshots');
    fileIds.push(f.fileId);
    for (const s of f.symbols) {
      if (s.fileId !== f.fileId) throw new Error('Symbol file mismatch');
      symbols.add({
        id: s.id,
        file_id: s.fileId,
        parent_id: s.parentId,
        name: s.name,
        qualified_name: s.qualifiedName,
        kind: s.kind,
        start_line: s.range.start.line,
        start_column: s.range.start.column,
        end_line: s.range.end.line,
        end_column: s.range.end.column,
        parameters: s.parameters,
        return_type: s.returnType,
        is_exported: s.isExported,
        is_async: s.isAsync,
        is_static: s.isStatic,
        decorators: s.decorators,
        metadata: s.metadata ?? {},
      });
    }
    for (const e of f.relationships) {
      if (e.resolution === 'RESOLVED') resolved++;
      if (e.resolution === 'UNRESOLVED') unresolved++;
      if (e.resolution === 'EXTERNAL') external++;
      edges.add({
        id: randomUUID(),
        source_id: e.sourceId,
        target_id: e.targetId,
        kind: e.kind,
        resolution: e.resolution,
        target_name: e.targetName,
        line: e.range?.start.line,
        column: e.range?.start.column,
        metadata: { ...e.metadata, range: e.range },
      });
    }
    facts.add({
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
  }
  facts.flush();
  symbols.flush();
  edges.flush();
  return {
    analysisId,
    fileIds,
    facts: facts.payloads,
    symbols: symbols.payloads,
    edges: edges.payloads,
    counts: {
      symbols: symbols.count,
      relationships: edges.count,
      resolved,
      unresolved,
      external,
    },
  };
}

// Caller holds the snapshot ownership lock. All writes commit or roll back together.
export async function replaceGraph(
  tx: Prisma.TransactionClient,
  graph: ReturnType<typeof prepareGraph>,
) {
  const { analysisId, fileIds, counts } = graph;
  await tx.codeRelationship.deleteMany({ where: { analysisId } });
  await tx.codeSymbol.deleteMany({ where: { analysisId } });
  const keep = fileIds.length
    ? Prisma.sql`AND id NOT IN (${Prisma.join(fileIds.map((id) => Prisma.sql`${id}::uuid`))})`
    : Prisma.empty;
  await tx.$executeRaw`UPDATE repository_files SET ast_facts=NULL WHERE analysis_id=${analysisId}::uuid AND ast_facts IS NOT NULL ${keep}`;
  let updated = 0,
    inserted = 0,
    linked = 0;
  for (const payload of graph.facts)
    updated += await tx.$executeRaw`
 UPDATE repository_files f SET ast_facts=u.facts
 FROM jsonb_to_recordset(${payload}::jsonb) AS u(id uuid,facts jsonb)
 WHERE f.analysis_id=${analysisId}::uuid AND f.id=u.id`;
  if (updated !== fileIds.length) throw new Error('Snapshot file mismatch');
  // Use PostgreSQL table types for UUIDs, enums and JSON. Keep created_at defaults.
  for (const payload of graph.symbols)
    inserted += await tx.$executeRaw`
 INSERT INTO code_symbols (analysis_id,id,file_id,parent_id,name,qualified_name,kind,start_line,start_column,end_line,end_column,parameters,return_type,is_exported,is_async,is_static,decorators,metadata)
 SELECT ${analysisId}::uuid,s.id,s.file_id,s.parent_id,s.name,s.qualified_name,s.kind,s.start_line,s.start_column,s.end_line,s.end_column,s.parameters,s.return_type,s.is_exported,s.is_async,s.is_static,s.decorators,s.metadata
 FROM jsonb_populate_recordset(NULL::code_symbols,${payload}::jsonb) AS s`;
  if (inserted !== counts.symbols)
    throw new Error('Snapshot symbol count mismatch');
  for (const payload of graph.edges)
    linked += await tx.$executeRaw`
 INSERT INTO code_relationships (analysis_id,id,source_id,target_id,kind,resolution,target_name,line,"column",metadata)
 SELECT ${analysisId}::uuid,e.id,e.source_id,e.target_id,e.kind,e.resolution,e.target_name,e.line,e."column",e.metadata
 FROM jsonb_populate_recordset(NULL::code_relationships,${payload}::jsonb) AS e`;
  if (linked !== counts.relationships)
    throw new Error('Snapshot relationship count mismatch');
}
