import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { PersistenceModule } from './analysis/persistence/persistence.module.js';
import { SnapshotAnalysisService } from './analysis/persistence/snapshot-analysis.service.js';
import { PrismaService } from './prisma/prisma.service.js';
import { startProcessor } from './jobs/analysis.processor.js';
import { redisUrl } from './jobs/queue.js';

@Module({
  imports: [ConfigModule.forRoot({ isGlobal: true }), PersistenceModule],
})
class WorkerModule {}

async function main() {
  await ConfigModule.envVariablesLoaded;
  const url = redisUrl();
  if (!url) throw Error('Set REDIS_URL for the worker.');
  const app = await NestFactory.createApplicationContext(WorkerModule);
  const processor = startProcessor(
    url,
    app.get(PrismaService),
    app.get(SnapshotAnalysisService),
  );
  let stopping = false;
  const stop = async () => {
    if (stopping) return;
    stopping = true;
    await processor.close();
    await app.close();
  };
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
}
void main();
