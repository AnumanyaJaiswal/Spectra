import { Module } from '@nestjs/common';
import { PrismaModule } from '../../prisma/prisma.module.js';
import { GraphService } from './graph.service.js';

@Module({
  imports: [PrismaModule],
  providers: [GraphService],
  exports: [GraphService],
})
export class GraphModule {}