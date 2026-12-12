import {
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnModuleDestroy,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';

const hour = 3600000;
function hours(key: string, fallback: number) {
  const value = Number(process.env[key] ?? fallback);
  if (!Number.isSafeInteger(value) || value < 1 || value > 87600)
    throw new Error(key + ' must be 1..87600 whole hours');
  return value * hour;
}

export function blobCutoff() {
  return new Date(Date.now() - hours('BLOB_TTL_HOURS', 24));
}

export async function touchSnapshot(db: PrismaService, id: string, last: Date) {
  // Avoid writing the same analysis for every file in a scan.
  if (Date.now() - last.getTime() < 60000) return;
  await db.repositoryAnalysis.update({
    where: { id },
    data: { lastAccessedAt: new Date() },
  });
}

@Injectable()
export class StorageCleanup implements OnApplicationBootstrap, OnModuleDestroy {
  private timer?: NodeJS.Timeout;
  private running?: Promise<void>;
  private readonly log = new Logger(StorageCleanup.name);
  constructor(private readonly db: PrismaService) {}

  onApplicationBootstrap() {
    hours('SNAPSHOT_TTL_HOURS', 168);
    blobCutoff();
    if (process.env.STORAGE_CLEANUP_ENABLED !== 'true') return;
    const tick = () => {
      this.running ??= this.sweep()
        .catch(() =>
          this.log.error(
            'Storage cleanup failed. Check database connectivity and migrations.',
          ),
        )
        .finally(() => {
          this.running = undefined;
        });
    };
    this.timer = setInterval(tick, hour).unref();
    tick();
  }

  async onModuleDestroy() {
    clearInterval(this.timer);
    await this.running;
  }

  async sweep() {
    const cutoff = new Date(Date.now() - hours('SNAPSHOT_TTL_HOURS', 168));
    const blobs = await this.db.$executeRaw`
      DELETE FROM blob_cache WHERE sha IN (
        SELECT sha FROM blob_cache WHERE last_accessed_at < ${blobCutoff()}
        ORDER BY last_accessed_at LIMIT 1000 FOR UPDATE SKIP LOCKED
      )`;
    const snapshots = await this.db.$executeRaw`
      DELETE FROM repository_analyses WHERE id IN (
        SELECT a.id FROM repository_analyses a
        WHERE a.last_accessed_at < ${cutoff} AND NOT a.pinned
          AND a.status <> 'RUNNING'
          AND NOT EXISTS (SELECT 1 FROM conversations c WHERE c.analysis_id = a.id)
          AND NOT EXISTS (SELECT 1 FROM explanations e WHERE e.analysis_id = a.id)
        ORDER BY a.last_accessed_at LIMIT 5 FOR UPDATE OF a SKIP LOCKED
      )`;
    this.log.log(`Expired ${blobs} blobs and ${snapshots} snapshots`);
  }
}