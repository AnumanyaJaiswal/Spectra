import { CacheService } from '../../jobs/cache.service.js';
import { bounded, dispatch } from '../../jobs/queue.js';
import { workerDiagnostic } from '../persistence/failure.js';
// Import ke baad pending snapshots ko ek-ek karke process karta hai.

import {
  ConflictException,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnModuleDestroy,
} from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service.js';
import {
  leaseMs,
  SnapshotAnalysisService,
} from '../persistence/snapshot-analysis.service.js';

@Injectable()
export class AnalysisQueue implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly log = new Logger(AnalysisQueue.name);
  private task?: Promise<void>;
  private timer?: NodeJS.Timeout;
  private stopping = false;
  private again = false;
  constructor(
    private readonly db: PrismaService,
    private readonly engine: SnapshotAnalysisService,
    private readonly cache: CacheService,
  ) {}
  onApplicationBootstrap() {
    if (!this.cache.enabled) this.wake();
  }
  async onModuleDestroy() {
    this.stopping = true;
    clearTimeout(this.timer);
    await this.task;
  }

  // request() database mein job record karwa kar wake() call karta hai. Caller ko source analysis finish hone tak wait nahi karna padta.
  async request(repositoryId: string, analysisId: string) {
    const { status, cached } = await this.engine.run(
      repositoryId,
      analysisId,
      {},
      false,
      'enqueue',
    );
    if (!cached) {
      if (!this.cache.enabled) this.wake();
      else if (status === 'PENDING') {
        try {
          await bounded(
            dispatch(this.cache.connection(), { repositoryId, analysisId }),
            2000,
          );
        } catch {
          this.log.warn(
            'Dispatch deferred to worker recovery for ' + analysisId,
          );
        }
      }
    }
    return { status, cached };
  }

  // No continuous polling of an idle Neon database.
  private wake() {
    if (this.stopping) return;
    if (this.task) {
      this.again = true;
      return;
    }
    clearTimeout(this.timer);
    this.task = this.drain()
      .catch((error: unknown) => {
        this.log.error(
          'Analysis queue unavailable. Retrying in 30 seconds. ' +
            workerDiagnostic(error),
        );
        this.schedule(30000);
      })
      .finally(() => {
        this.task = undefined;
        if (this.again) {
          this.again = false;
          this.wake();
        }
      });
  }
  private schedule(ms: number) {
    if (!this.stopping) this.timer = setTimeout(() => this.wake(), ms).unref();
  }
  private async drain() {
    while (!this.stopping) {
      const job = await this.db.repositoryAnalysis.findFirst({
        where: {
          staticAnalysisSummary: { path: ['httpJob'], equals: true },
          staticAnalysisStatus: { in: ['PENDING', 'RUNNING'] },
        },
        orderBy: [
          { staticAnalysisStartedAt: { sort: 'asc', nulls: 'first' } },
          { createdAt: 'asc' },
          { id: 'asc' },
        ],
        select: {
          id: true,
          repositoryId: true,
          staticAnalysisStatus: true,
          staticAnalysisStartedAt: true,
        },
      });
      if (!job) return;
      if (
        job.staticAnalysisStatus === 'RUNNING' &&
        job.staticAnalysisStartedAt
      ) {
        const left =
          job.staticAnalysisStartedAt.getTime() + leaseMs - Date.now();
        if (left > 0) {
          this.schedule(left + 100);
          return;
        }
      }
      try {
        await this.engine.run(job.repositoryId, job.id, {}, false, 'worker');
      } catch (error) {
        if (error instanceof ConflictException) continue;
        this.log.error(
          'Analysis failed for snapshot ' +
            job.id +
            ' ' +
            workerDiagnostic(error),
        );
        const row = await this.db.repositoryAnalysis.findUnique({
          where: { id: job.id },
          select: { staticAnalysisStatus: true },
        });
        if (row?.staticAnalysisStatus === 'PENDING') throw error;
      }
    }
  }
}
