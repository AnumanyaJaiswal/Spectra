import { StorageCleanup } from './storage.js';
import { Module } from '@nestjs/common';
import { GitHubModule } from '../github/github.module.js';
import { PrismaModule } from '../prisma/prisma.module.js';
import { RepositoriesService } from './repositories.service.js';

@Module({
  imports: [GitHubModule, PrismaModule],
  providers: [RepositoriesService, StorageCleanup],
  exports: [RepositoriesService],
})
export class RepositoriesModule {}