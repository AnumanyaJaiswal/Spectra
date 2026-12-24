import { CacheService } from '../../jobs/cache.service.js';
// Is file ki responsibility database mein stored analysis results frontend ke liye fetch karna hai.

import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  PayloadTooLargeException,
} from '@nestjs/common';
import type { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { GraphService } from '../graph/graph.service.js';
import { summarizeGraph } from '../graph/summary.js';
import { mermaid } from '../graph/mermaid.js';
import { readRoutes } from '../routes/read-routes.js';
import { leaseMs } from '../persistence/snapshot-analysis.service.js';
import type { SymbolQuery, EdgeQuery, GraphQuery } from './query.dto.js';

function page<T extends { id: string }>(data: T[], limit: number) {
  const items = data.slice(0, limit);
  return {
    items,
    nextAfter: data.length > limit ? items[items.length - 1].id : null,
  };
}
@Injectable()
export class AnalysisReader {
  constructor(
    private readonly db: PrismaService,
    private readonly graphs: GraphService,
    private readonly cache: CacheService,
  ) {}
  async status(repositoryId: string, id: string) {
    const row = await this.db.repositoryAnalysis.findFirst({
      where: { id, repositoryId },
      select: {
        staticAnalysisStatus: true,
        staticAnalysisSummary: true,
        staticAnalysisStartedAt: true,
        staticAnalysisCompletedAt: true,
        staticAnalysisVersion: true,
        staticAnalysisError: true,
      },
    });
    if (!row) throw new NotFoundException('Snapshot not found');
    const status = row.staticAnalysisStatus;
    const expired =
      status === 'RUNNING' &&
      (!row.staticAnalysisStartedAt ||
        Date.now() - row.staticAnalysisStartedAt.getTime() >= leaseMs);
    return {
      analysisId: id,
      status,
      queue: this.cache.enabled ? 'bullmq' : 'local',
      progress: ['COMPLETED', 'PARTIAL'].includes(status)
        ? { stage: 'done', percent: 100 }
        : status !== 'FAILED' &&
            row.staticAnalysisSummary &&
            typeof row.staticAnalysisSummary === 'object' &&
            !Array.isArray(row.staticAnalysisSummary)
          ? (row.staticAnalysisSummary.progress ?? null)
          : null,
      startedAt: row.staticAnalysisStartedAt,
      completedAt: row.staticAnalysisCompletedAt,
      version: row.staticAnalysisVersion,
      error: row.staticAnalysisError,
      expired,
      summary: ['PARTIAL', 'COMPLETED'].includes(status)
        ? row.staticAnalysisSummary
        : null,
    };
  }
  private ready<T>(
    repositoryId: string,
    id: string,
    read: (tx: Prisma.TransactionClient) => Promise<T>,
  ) {
    return this.db.$transaction(
      async (tx) => {
        const row = await tx.repositoryAnalysis.findFirst({
          where: { id, repositoryId },
          select: { staticAnalysisStatus: true },
        });
        if (!row) throw new NotFoundException('Snapshot not found');
        if (!['COMPLETED', 'PARTIAL'].includes(row.staticAnalysisStatus))
          throw new ConflictException(
            'Analysis not ready: ' + row.staticAnalysisStatus,
          );
        return {
          analysisId: id,
          status: row.staticAnalysisStatus,
          ...(await read(tx)),
        };
      },
      { isolationLevel: 'RepeatableRead', maxWait: 10000, timeout: 30000 },
    );
  }
  symbols(repo: string, analysisId: string, q: SymbolQuery) {
    return this.ready(repo, analysisId, async (tx) =>
      page(
        await tx.codeSymbol.findMany({
          where: {
            analysisId,
            fileId: q.fileId,
            kind: q.kind,
            id: q.after ? { gt: q.after } : undefined,
            name: q.q ? { contains: q.q, mode: 'insensitive' } : undefined,
          },
          select: {
            id: true,
            fileId: true,
            parentId: true,
            name: true,
            qualifiedName: true,
            kind: true,
            startLine: true,
            endLine: true,
            startColumn: true,
            endColumn: true,
            isExported: true,
            isAsync: true,
            isStatic: true,
            returnType: true,
          },
          orderBy: { id: 'asc' },
          take: q.limit + 1,
        }),
        q.limit,
      ),
    );
  }
  edges(repo: string, analysisId: string, q: EdgeQuery) {
    return this.ready(repo, analysisId, async (tx) =>
      page(
        (
          await tx.codeRelationship.findMany({
            where: {
              analysisId,
              kind: q.kind,
              resolution: q.resolution,
              ...(q.jvmRole
                ? { metadata: { path: ['jvmRole'], equals: q.jvmRole } }
                : {}),
              sourceId: q.sourceId,
              targetId: q.targetId,
              id: q.after ? { gt: q.after } : undefined,
            },
            select: {
              id: true,
              sourceId: true,
              targetId: true,
              kind: true,
              targetName: true,
              metadata: true,
              resolution: true,
              line: true,
              column: true,
            },
            orderBy: { id: 'asc' },
            take: q.limit + 1,
          })
        ).map(({ metadata, ...edge }) => {
          if (
            !metadata ||
            typeof metadata !== 'object' ||
            Array.isArray(metadata) ||
            typeof metadata.jvmRole !== 'string'
          )
            return edge;
          return {
            ...edge,
            jvmRole: metadata.jvmRole,
            jvmRule: metadata.jvmRule ?? null,
            evidence: metadata.evidence ?? null,
          };
        }),
        q.limit,
      ),
    );
  }
  async graph(repo: string, id: string, q: GraphQuery) {
    if (!this.cache.enabled) return this.renderGraph(repo, id, q);
    const row = await this.db.repositoryAnalysis.findFirst({
      where: { repositoryId: repo, id },
      select: {
        staticAnalysisStatus: true,
        staticAnalysisCompletedAt: true,
        staticAnalysisVersion: true,
      },
    });
    if (!row) throw new NotFoundException('Snapshot not found');
    if (
      !row.staticAnalysisCompletedAt ||
      !['COMPLETED', 'PARTIAL'].includes(row.staticAnalysisStatus)
    )
      return this.renderGraph(repo, id, q);
    return this.cache.graph(
      [
        repo,
        id,
        row.staticAnalysisCompletedAt,
        row.staticAnalysisVersion,
        q.view,
        q.focus,
        q.direction,
        q.depth,
        q.format,
      ],
      () => this.renderGraph(repo, id, q),
    );
  }
  private async renderGraph(repo: string, id: string, q: GraphQuery) {
    try {
      const graph = await this.graphs.getGraph(
        repo,
        id,
        q.view,
        q.focus
          ? {
              id: q.focus.toLowerCase(),
              depth: q.depth,
              direction: q.direction,
            }
          : undefined,
      );
      if (q.format === 'summary') return summarizeGraph(graph);
      if (q.format === 'mermaid')
        return {
          analysisId: id,
          status: graph.staticAnalysisStatus,
          diagram: mermaid(graph),
        };
      return graph;
    } catch (error) {
      if (
        error instanceof Error &&
        error.message.startsWith('Unknown focus ID')
      )
        throw new BadRequestException(error.message);
      if (
        error instanceof Error &&
        error.message.startsWith('Use JSON or focus')
      )
        throw new PayloadTooLargeException(error.message);
      throw error;
    }
  }
  async routes(repo: string, id: string) {
    try {
      return await readRoutes(this.db, repo, id);
    } catch (error) {
      if (error instanceof Error) {
        if (error.message === 'Snapshot not found')
          throw new NotFoundException(error.message);
        if (error.message.startsWith('Run Step 8'))
          throw new ConflictException('Run snapshot analysis first');
        if (error.message.endsWith('limit exceeded'))
          throw new PayloadTooLargeException(error.message);
      }
      throw error;
    }
  }
}
