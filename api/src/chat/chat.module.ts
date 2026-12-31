import { Module } from '@nestjs/common';
import { AiStateModule } from '../ai/state.module.js';
import { PrismaModule } from '../prisma/prisma.module.js';
import { RepositoriesModule } from '../repositories/repositories.module.js';
import { AnswerService } from './answer.service.js';
import { ChatController } from './chat.controller.js';
import { ConversationMemory } from './memory.js';
import { RetrievalService } from './retrieval.service.js';
import { SearchService } from './search.service.js';

@Module({
  imports: [PrismaModule, RepositoriesModule, AiStateModule],
  controllers: [ChatController],
  providers: [RetrievalService, SearchService, AnswerService, ConversationMemory],
})
export class ChatModule {}
