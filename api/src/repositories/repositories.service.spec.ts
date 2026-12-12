import { Test, TestingModule } from '@nestjs/testing';
import { vi } from 'vitest';
import { RepositoriesService } from './repositories.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { GitHubService } from '../github/github.service.js';

describe('RepositoriesService', () => {
  let service: RepositoriesService;
  const snapshot = { lastAccessedAt: new Date(), id: 'analysis-id', commitSha: 'commit-sha' };
  const repository = { id: 'repository-id', githubId: 123456789012345678n };
  const prisma = {
    repositoryAnalysis: { findFirst: vi.fn(), findUnique: vi.fn() },
    repository: { findUniqueOrThrow: vi.fn(), upsert: vi.fn() },
    repositoryFile: { findMany: vi.fn() },
  };
  const github = {
    getRepository: vi.fn(),
    getHead: vi.fn(),
  };

  beforeEach(async () => {
    prisma.repositoryAnalysis.findFirst.mockResolvedValue(snapshot);
    prisma.repositoryAnalysis.findUnique.mockResolvedValue({
      ...snapshot,
    });
    prisma.repository.findUniqueOrThrow.mockResolvedValue(repository);
    prisma.repository.upsert.mockResolvedValue({ id: 'repository-id' });
    prisma.repositoryFile.findMany.mockResolvedValue([]);
    github.getRepository.mockResolvedValue({
      id: 123,
      owner: { login: 'owner' },
      name: 'repo',
      default_branch: 'main',
      html_url: 'https://github.com/owner/repo',
      description: null,
      stargazers_count: 7,
      license: { spdx_id: 'MIT' },
    });
    github.getHead.mockResolvedValue({ commitSha: 'commit-sha', treeSha: 'tree-sha' });

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        RepositoriesService,
        { provide: PrismaService, useValue: prisma },
        { provide: GitHubService, useValue: github },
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

  it('only sends fields present in the current repository schema', async () => {
    await service.importRepository('https://github.com/owner/repo');

    expect(prisma.repository.upsert).toHaveBeenCalledWith({
      where: { githubId: 123n },
      update: {
        githubId: 123n,
        owner: 'owner',
        name: 'repo',
        url: 'https://github.com/owner/repo',
        description: null,
        defaultBranch: 'main',
        stars: 7,
        licenseSpdx: 'MIT',
      },
      create: {
        githubId: 123n,
        owner: 'owner',
        name: 'repo',
        url: 'https://github.com/owner/repo',
        description: null,
        defaultBranch: 'main',
        stars: 7,
        licenseSpdx: 'MIT',
      },
    });
  });
});