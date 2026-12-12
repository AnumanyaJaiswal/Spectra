import { StorageCleanup } from './storage.js';
import { Module } from '@nestjs/common';
import { GitHubModule } from '../github/github.module.js';
import { PrismaModule } from '../prisma/prisma.module.js';
import { RepositoriesController } from './repositories.controller.js';
import { RepositoriesService } from './repositories.service.js';

@Module({
  imports: [GitHubModule, PrismaModule],
  controllers: [RepositoriesController],
  providers: [RepositoriesService, StorageCleanup],
  exports: [RepositoriesService],
})
export class RepositoriesModule {}