import { Test, TestingModule } from '@nestjs/testing';
import { RepositoriesService } from './repositories.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { GitHubService } from '../github/github.service.js';

describe('RepositoriesService', () => {
  let service: RepositoriesService;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        RepositoriesService,
        { provide: PrismaService, useValue: {} },
        { provide: GitHubService, useValue: {} },
      ],
    }).compile();

    service = module.get<RepositoriesService>(RepositoriesService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });
});
