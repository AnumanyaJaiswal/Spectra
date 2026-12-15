// Ye database aur graph generation logic ke beech connection banayegi.

// Iska kaam hai:
// 1. Repository ID aur analysis ID validate karna.
// 2. Check karna ki Step 6 ka analysis complete hua hai ya nahi.
// 3. PostgreSQL se code symbols fetch karna.
// 4. Required relationships fetch karna.
// 5. buildGraph() call karna.
// 6. Final graph return karna.

import {
  ConflictException,
  Injectable,
  NotFoundException,
  PayloadTooLargeException,
} from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service.js';
import { buildGraph, kinds, type View, type Focus } from './build-graph.js';

@Injectable()
export class GraphService {
  constructor(private readonly db: PrismaService) {}
  async getGraph(
    repositoryId: string,
    analysisId: string,
    view: View,
    focus?: Focus,
  ) {
    if (!Object.hasOwn(kinds, view))
      throw new Error('Expected files, calls or inheritance');
    const data = await this.db.$transaction(
      async (tx) => {
        const row = await tx.repositoryAnalysis.findFirst({
          where: { id: analysisId, repositoryId },
          select: { commitSha: true, staticAnalysisStatus: true },
        });
        if (!row) throw new NotFoundException('Snapshot not found');
        if (!['COMPLETED', 'PARTIAL'].includes(row.staticAnalysisStatus))
          throw new ConflictException(
            'Finish Step 6 first: ' + row.staticAnalysisStatus,
          );
        const symbols = await tx.codeSymbol.findMany({
          where: { analysisId },
          select: {
            id: true,
            fileId: true,
            qualifiedName: true,
            kind: true,
            startLine: true,
          },
          take: 50001,
        });
        if (symbols.length > 50000)
          throw new PayloadTooLargeException('Graph exceeds 50000 symbols');
        const relations = await tx.codeRelationship.findMany({
          where: { analysisId, kind: { in: kinds[view] } },
          select: {
            sourceId: true,
            targetId: true,
            kind: true,
            resolution: true,
            line: true,
          },
          orderBy: [{ line: 'asc' }, { id: 'asc' }],
          take: 100001,
        });
        if (relations.length > 100000)
          throw new PayloadTooLargeException(
            'Graph exceeds 100000 relationships',
          );
        return { row, symbols, relations };
      },
      { isolationLevel: 'RepeatableRead', maxWait: 10000, timeout: 30000 },
    );
    return {
      repositoryId,
      analysisId,
      ...data.row,
      ...buildGraph(view, data.symbols, data.relations, focus),
    };
  }
}