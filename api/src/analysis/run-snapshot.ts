import 'reflect-metadata';
import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { PersistenceModule } from './persistence/persistence.module.js';
import { SnapshotAnalysisService } from './persistence/snapshot-analysis.service.js';

@Module({
  imports: [ConfigModule.forRoot({ isGlobal: true }), PersistenceModule],
})
class RunnerModule {}

async function main() {
  const [repositoryId, analysisId, flag] = process.argv.slice(2);
  const uuid = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
  if (
    !uuid.test(repositoryId) ||
    !uuid.test(analysisId) ||
    (flag && flag !== '--force')
  )
    throw new Error('Expected repositoryId analysisId [--force]');
  // Never trigger the periodic cleanup job in this one-off command.
  process.env.STORAGE_CLEANUP_ENABLED = 'false';
  const app = await NestFactory.createApplicationContext(RunnerModule, {
    logger: ['error'],
  });
  try {
    const result = await app
      .get(SnapshotAnalysisService)
      .run(repositoryId, analysisId, {}, flag === '--force');
    console.log(JSON.stringify(result, null, 2));
  } finally {
    await app.close();
  }
}
main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : 'Analysis failed');
  process.exitCode = 1;
});
