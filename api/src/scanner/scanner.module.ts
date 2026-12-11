import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module.js';
import { RepositoriesModule } from '../repositories/repositories.module.js';
import { ScannerController } from './scanner.controller.js';
import { ScannerService } from './scanner.service.js';

@Module({
  imports: [PrismaModule, RepositoriesModule],
  controllers: [ScannerController],
  providers: [ScannerService],
})
export class ScannerModule {}