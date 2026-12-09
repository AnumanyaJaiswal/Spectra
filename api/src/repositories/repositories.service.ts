import {
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { Prisma } from '../generated/prisma/client.js';
import { GitHubService } from '../github/github.service.js';
import { parseRepositoryUrl } from '../github/repository-url.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { getSkipReason, overviewRole } from './file-policy.js';

@Injectable()
export class RepositoriesService {
  constructor(  
    private readonly prisma: PrismaService,
    private readonly github: GitHubService,
  ) {}

  async importRepository(url: string) {
    const input = parseRepositoryUrl(url);
    const remote = await this.github.getRepository(input.owner, input.repo);

    const owner = remote.owner.login;
    const repo = remote.name;
    const { commitSha, treeSha } = await this.github.getHead(
      owner, repo, remote.default_branch,
    );

    const metadata = {
      githubId: BigInt(remote.id),
      owner,
      name: repo,
      fullName: `${owner}/${repo}`,
      url: remote.html_url,
      description: remote.description,
      defaultBranch: remote.default_branch,
      stars: remote.stargazers_count,
      license: remote.license?.spdx_id ?? null,
      licenseSpdx: remote.license?.spdx_id ?? null,
    };

    const repository = await this.prisma.repository.upsert({
      where: { githubId: BigInt(remote.id) },
      update: metadata,
      create: metadata,
    });

    const repositoryId = repository.id;
    const key = { repositoryId_commitSha: { repositoryId, commitSha } };

    const existing = await this.prisma.repositoryAnalysis.findUnique({
      where: key,
      select: { id: true },
    });

    if (existing) {
      return { repositoryId, analysisId: existing.id, commitSha, reused: true };
    }

    const tree = await this.github.getTree(owner, repo, treeSha);
    const languages = await this.github.getLanguages(owner, repo);

    const files = tree.map((entry) => ({
      path: entry.path,
      type: entry.type,
      mode: entry.mode,
      sha: entry.sha,
      size: entry.size ?? null,
      skipReason: getSkipReason(entry),
      content: null as string | null,
    }));

    for (const file of files) {
      if (file.skipReason || !overviewRole(file.path)) continue;

      file.content = await this.github.getText(owner, repo, file.sha);

      if (file.content === null) {
        file.skipReason = 'binary-or-invalid-utf8';
      }
    }

    try {
      const analysis = await this.prisma.repositoryAnalysis.create({
        data: {
          repositoryId,
          commitSha,
          treeSha,
          branch: remote.default_branch,
          languages,
          files: { createMany: { data: files } },
        },
        select: { id: true },
      });

      return { repositoryId, analysisId: analysis.id, commitSha, reused: false };
    } catch (error) {
      // A second request may have imported this commit at the same time.
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        const saved = await this.prisma.repositoryAnalysis.findUnique({
          where: key,
          select: { id: true },
        });

        if (saved) {
          return { repositoryId, analysisId: saved.id, commitSha, reused: true };
        }
      }

      throw error;
    }
  }

  private async getSnapshot(repositoryId: string, analysisId?: string) {
    const snapshot = await this.prisma.repositoryAnalysis.findFirst({
      where: { repositoryId, id: analysisId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });

    if (!snapshot) {
      throw new NotFoundException('Repository snapshot not found.');
    }

    return snapshot;
  }

  async getOverview(repositoryId: string, analysisId?: string) {
    const snapshot = await this.getSnapshot(repositoryId, analysisId);
    const repository = await this.prisma.repository.findUniqueOrThrow({
      where: { id: repositoryId },
    });

    // Only overview files are fetched here. Source files can stay cached in DB.
    const paths = await this.prisma.repositoryFile.findMany({
      where: { analysisId: snapshot.id, type: 'blob', skipReason: null },
      select: { path: true },
      orderBy: { path: 'asc' },
    });

    const overviewPaths = paths.map((f) => f.path).filter((p) => overviewRole(p));
    const docs = await this.prisma.repositoryFile.findMany({
      where: { analysisId: snapshot.id, path: { in: overviewPaths } },
      select: { path: true, content: true },
      orderBy: { path: 'asc' },
    });

    const readme =
      docs.find((f) => overviewRole(f.path) === 'readme' && !f.path.includes('/')) ??
      docs.find((f) => overviewRole(f.path) === 'readme');

    const license = docs.find((f) => overviewRole(f.path) === 'license');
    const manifest = docs.find((f) => f.path === 'package.json');

    let packageJson: unknown = null;
    let packageJsonError: string | null = null;

    if (manifest?.content != null) {
      try {
        packageJson = JSON.parse(manifest.content);
      } catch {
        packageJsonError = 'Root package.json contains invalid JSON.';
      }
    }

    return {
      repository: {
        ...repository,
        githubId: repository.githubId?.toString() ?? null,
      },
      analysis: snapshot,
      readme: readme ?? null,
      license: license ?? null,
      packageJson,
      packageJsonError,
    };
  }

  async getTree(repositoryId: string, analysisId?: string) {
    const snapshot = await this.getSnapshot(repositoryId, analysisId);

    const entries = await this.prisma.repositoryFile.findMany({
      where: { analysisId: snapshot.id },
      orderBy: { path: 'asc' },
      select: {
        id: true,
        path: true,
        type: true,
        size: true,
        skipReason: true,
      },
    });

    return { analysisId: snapshot.id, commitSha: snapshot.commitSha, entries };
  }

  async getFile(repositoryId: string, fileId: string, analysisId?: string) {
    const snapshot = analysisId
      ? await this.getSnapshot(repositoryId, analysisId)
      : await this.getSnapshot(repositoryId);

    const file = await this.prisma.repositoryFile.findFirst({
      where: {
        id: fileId,
        analysisId: snapshot.id,
        analysis: { repositoryId },
      },
      include: {
        analysis: {
          select: {
            commitSha: true,
            repository: { select: { owner: true, name: true } },
          },
        },
      },
    });

    if (!file) throw new NotFoundException('File not found in this repository.');

    if (file.skipReason) {
      throw new UnprocessableEntityException(`Cannot open file: ${file.skipReason}`);
    }

    let content = file.content;

    if (content === null) {
      const { owner, name } = file.analysis.repository;
      content = await this.github.getText(owner, name, file.sha);

      if (content === null) {
        await this.prisma.repositoryFile.update({
          where: { id: file.id },
          data: { skipReason: 'binary-or-invalid-utf8' },
        });
        throw new UnprocessableEntityException('File is not UTF-8 text.');
      }

      await this.prisma.repositoryFile.update({
        where: { id: file.id },
        data: { content },
      });
    }

    return {
      id: file.id,
      path: file.path,
      sha: file.sha,
      size: file.size,
      commitSha: file.analysis.commitSha,
      content,
    };
  }
}