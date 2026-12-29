import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module.js';
import { RepositoriesModule } from '../repositories/repositories.module.js';
import { RetrievalService } from './retrieval.service.js';

@Module({
  imports: [PrismaModule, RepositoriesModule],
  providers: [RetrievalService],
  exports: [RetrievalService],
})
export class ChatModule {}