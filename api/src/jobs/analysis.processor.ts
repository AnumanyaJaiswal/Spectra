// Redis queue se analysis jobs lena aur process karna hai.

import { ConflictException, Logger, NotFoundException } from '@nestjs/common';
import { Worker, UnrecoverableError } from 'bullmq';
import type { PrismaService } from '../prisma/prisma.service.js';
import {
  leaseMs,
  type SnapshotAnalysisService,
} from '../analysis/persistence/snapshot-analysis.service.js';
import { workerDiagnostic } from '../analysis/persistence/failure.js';
import {
  queueName,
  producer,
  dispatch,
  transient,
  maxAttempts,
  type Task,
} from './queue.js';

export async function processAnalysis(
  engine: SnapshotAnalysisService,
  data: Task,
  attempt: number,
) {
  try {
    await engine.run(data.repositoryId, data.analysisId, {}, false, 'worker', {
      attempt,
      maxAttempts,
    });
  } catch (error) {
    if (
      error instanceof ConflictException ||
      error instanceof NotFoundException
    )
      return;
    const safe = workerDiagnostic(error);
    if (!transient(error)) throw new UnrecoverableError(safe);
    throw new Error(safe);
  }
}

export function startProcessor(
  url: string,
  db: PrismaService,
  engine: SnapshotAnalysisService,
) {
  const concurrency = Number(process.env.ANALYSIS_CONCURRENCY ?? 1);
  if (!Number.isInteger(concurrency) || concurrency < 1 || concurrency > 8)
    throw Error('ANALYSIS_CONCURRENCY must be 1..8');
  const queue = producer(url);
  const worker = new Worker<Task>(
    queueName,
    (job) => processAnalysis(engine, job.data, job.attemptsMade + 1),
    {
      connection: { url, maxRetriesPerRequest: null },
      concurrency,
      lockDuration: 120000,
    },
  );
  worker.on('failed', (job) =>
    Logger.warn('Analysis attempt failed for ' + job?.id, queueName),
  );
  worker.on('error', () => Logger.warn('Worker connection error', queueName));
  // PostgreSQL is authoritative. Reconcile after a crash between the SQL commit and queue.add.
  let closing = false;
  let running: Promise<void> | undefined;
  async function reconcile() {
    let after: string | undefined;
    while (!closing) {
      const rows: { id: string; repositoryId: string }[] =
        await db.repositoryAnalysis.findMany({
          where: {
            id: after ? { gt: after } : undefined,
            staticAnalysisSummary: { path: ['httpJob'], equals: true },
            OR: [
              { staticAnalysisStatus: 'PENDING' },
              {
                staticAnalysisStatus: 'RUNNING',
                OR: [
                  { staticAnalysisStartedAt: null },
                  {
                    staticAnalysisStartedAt: {
                      lt: new Date(Date.now() - leaseMs),
                    },
                  },
                ],
              },
            ],
          },
          select: { id: true, repositoryId: true },
          orderBy: { id: 'asc' },
          take: 100,
        });
      for (const row of rows) {
        if (closing) return;
        await dispatch(queue, {
          repositoryId: row.repositoryId,
          analysisId: row.id,
        });
      }
      if (rows.length < 100) return;
      after = rows.at(-1)!.id;
    }
  }
  function tick() {
    running ??= reconcile()
      .catch((e) =>
        Logger.warn('Recovery deferred ' + workerDiagnostic(e), queueName),
      )
      .finally(() => {
        running = undefined;
      });
  }
  tick();
  const timer = setInterval(tick, 60000);
  return {
    worker,
    async close() {
      closing = true;
      clearInterval(timer);
      await worker.close();
      await queue.close();
      await running;
    },
  };
}
