import { Test, TestingModule } from '@nestjs/testing';
import { vi } from 'vitest';
import { RepositoriesService } from './repositories.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { GitHubService } from '../github/github.service.js';

describe('RepositoriesService', () => {
  let service: RepositoriesService;
  const snapshot = { id: 'analysis-id', commitSha: 'commit-sha' };
  const repository = { id: 'repository-id', githubId: 123456789012345678n };
  const prisma = {
    repositoryAnalysis: { findFirst: vi.fn() },
    repository: { findUniqueOrThrow: vi.fn() },
    repositoryFile: { findMany: vi.fn() },
  };

  beforeEach(async () => {
    prisma.repositoryAnalysis.findFirst.mockResolvedValue(snapshot);
    prisma.repository.findUniqueOrThrow.mockResolvedValue(repository);
    prisma.repositoryFile.findMany.mockResolvedValue([]);

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        RepositoriesService,
        { provide: PrismaService, useValue: prisma },
        { provide: GitHubService, useValue: {} },
      ],
    }).compile();

    service = module.get<RepositoriesService>(RepositoriesService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  it('returns a JSON-serializable GitHub ID in the overview', async () => {
    const overview = await service.getOverview('repository-id');

    expect(overview.repository.githubId).toBe('123456789012345678');
    expect(() => JSON.stringify(overview)).not.toThrow();
  });
});
