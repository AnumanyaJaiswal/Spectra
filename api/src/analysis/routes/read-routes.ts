// 	Database se routes aur connected function calls fetch karegi.

import type { PrismaService } from '../../prisma/prisma.service.js';
import type { RouteFact } from '../types/analysis.types.js';

// Fetch just the routes, not the full astFacts JSON or source text.
export async function readRoutes(
  db: PrismaService,
  repositoryId: string,
  analysisId: string,
) {
  return db.$transaction(
    async (tx) => {
      const snapshot = await tx.repositoryAnalysis.findFirst({
        where: { repositoryId, id: analysisId },
        select: { staticAnalysisStatus: true, staticAnalysisSummary: true },
      });
      if (!snapshot) throw new Error('Snapshot not found');
      const summary = snapshot.staticAnalysisSummary;
      if (
        !['COMPLETED', 'PARTIAL'].includes(snapshot.staticAnalysisStatus) ||
        !summary ||
        typeof summary !== 'object' ||
        !('routes' in summary)
      )
        throw new Error('Run Step 8 snapshot analysis first');
      const rows = await tx.$queryRaw<{ file: string; route: RouteFact }[]>`
 SELECT f.path AS file, item.route
 FROM repository_files f
 CROSS JOIN LATERAL jsonb_array_elements(f.ast_facts->'routes') WITH ORDINALITY AS item(route,idx)
 WHERE f.analysis_id=${analysisId}::uuid
 ORDER BY f.path,item.idx LIMIT 10001`;
      if (rows.length > 10000) throw new Error('Route limit exceeded');
      const ids = [
        ...new Set(
          rows.flatMap((x) => (x.route.handlerId ? [x.route.handlerId] : [])),
        ),
      ];
      const calls = ids.length
        ? await tx.codeRelationship.findMany({
            where: { analysisId, kind: 'CALLS', sourceId: { in: ids } },
            select: {
              sourceId: true,
              targetName: true,
              line: true,
              resolution: true,
              target: { select: { qualifiedName: true, id: true } },
            },
            orderBy: [{ line: 'asc' }, { column: 'asc' }],
            take: 50001,
          })
        : [];
      if (calls.length > 50000) throw new Error('Handler call limit exceeded');
      const grouped = new Map<string, typeof calls>();
      for (const c of calls) {
        const list = grouped.get(c.sourceId) ?? [];
        list.push(c);
        grouped.set(c.sourceId, list);
      }
      return {
        analysisId,
        status: snapshot.staticAnalysisStatus,
        count: rows.length,
        routes: rows.map(({ file, route }) => ({ file, ...route })),
        callsByHandler: Object.fromEntries(grouped),
      };
    },
    { isolationLevel: 'RepeatableRead', maxWait: 10000, timeout: 30000 },
  );
}
