// Snapshot analysis persistence service aur uski Analysis, Prisma, Repository dependencies ko wire karne ke liye.
import { Module } from '@nestjs/common';
import { PrismaModule } from '../../prisma/prisma.module.js';
import { RepositoriesModule } from '../../repositories/repositories.module.js';
import { AnalysisModule } from '../analysis.module.js';
import { SnapshotAnalysisService } from './snapshot-analysis.service.js';

@Module({
  imports: [PrismaModule, RepositoriesModule, AnalysisModule],
  providers: [SnapshotAnalysisService],
  exports: [SnapshotAnalysisService],
})
export class PersistenceModule {}
