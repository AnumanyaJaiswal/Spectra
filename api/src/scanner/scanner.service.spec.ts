import { Test, TestingModule } from '@nestjs/testing';
import { ScannerService } from './scanner.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { RepositoriesService } from '../repositories/repositories.service.js';

describe('ScannerService', () => {
  let service: ScannerService;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ScannerService,
        { provide: PrismaService, useValue: {} },
        { provide: RepositoriesService, useValue: {} },
      ],
    }).compile();

    service = module.get<ScannerService>(ScannerService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });
});
