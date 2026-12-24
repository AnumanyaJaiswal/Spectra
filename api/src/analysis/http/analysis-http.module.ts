import { CacheService } from '../../jobs/cache.service.js';
import { Module } from '@nestjs/common';
import { PrismaModule } from '../../prisma/prisma.module.js';
import { RepositoriesModule } from '../../repositories/repositories.module.js';
import { RepositoriesController } from '../../repositories/repositories.controller.js';
import { PersistenceModule } from '../persistence/persistence.module.js';
import { GraphModule } from '../graph/graph.module.js';
import { AnalysisQueue } from './analysis-queue.js';
import { AnalysisController } from './analysis.controller.js';
import { AnalysisReader } from './analysis-reader.js';

@Module({
  imports: [PrismaModule, RepositoriesModule, PersistenceModule, GraphModule],
  controllers: [RepositoriesController, AnalysisController],
  providers: [AnalysisQueue, AnalysisReader, CacheService],
})
export class AnalysisHttpModule {}
