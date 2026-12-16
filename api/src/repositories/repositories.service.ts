import {
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { Prisma } from '../generated/prisma/client.js';
import { GitHubService } from '../github/github.service.js';
import { parseRepositoryUrl } from '../github/repository-url.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { blobCutoff, touchSnapshot } from './storage.js';
import { compactTree, getSkipReason, overviewRole } from './file-policy.js';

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
      owner,
      repo,
      remote.default_branch,
    );

    const metadata = {
      githubId: BigInt(remote.id),
      owner,
      name: repo,
      url: remote.html_url,
      description: remote.description,
      defaultBranch: remote.default_branch,
      stars: remote.stargazers_count,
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
      select: { id: true, lastAccessedAt: true },
    });

    if (existing) {
      await touchSnapshot(this.prisma, existing.id, existing.lastAccessedAt);
      return { repositoryId, analysisId: existing.id, commitSha, reused: true };
    }

    const tree = await this.github.getTree(owner, repo, treeSha);
    const languages = await this.github.getLanguages(owner, repo);

    const retained = compactTree(tree);
    if (retained.length > 10000) {
      throw new UnprocessableEntityException(
        `Repository contains ${retained.length} entries after filtering. Maximum is 10000.`,
      );
    }
    const files = retained.map((entry) => ({
      path: entry.path,
      type: entry.type,
      mode: entry.mode,
      sha: entry.sha,
      size: entry.size ?? null,
      skipReason: getSkipReason(entry),
    }));

    try {
      const analysis = await this.prisma.$transaction(
        async (tx) => {
          const row = await tx.repositoryAnalysis.create({
            data: {
              repositoryId,
              commitSha,
              treeSha,
              branch: remote.default_branch,
              languages,
            },
            select: { id: true, lastAccessedAt: true },
          });
          for (let start = 0; start < files.length; start += 1000) {
            await tx.repositoryFile.createMany({
              data: files
                .slice(start, start + 1000)
                .map((file) => ({ ...file, analysisId: row.id })),
            });
          }
          return row;
        },
        { timeout: 60000 },
      );

      return {
        repositoryId,
        analysisId: analysis.id,
        commitSha,
        reused: false,
      };
    } catch (error) {
      // A second request may have imported this commit at the same time.
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        const saved = await this.prisma.repositoryAnalysis.findUnique({
          where: key,
          select: { id: true, lastAccessedAt: true },
        });

        if (saved) {
          await touchSnapshot(this.prisma, saved.id, saved.lastAccessedAt);
          return {
            repositoryId,
            analysisId: saved.id,
            commitSha,
            reused: true,
          };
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

    await touchSnapshot(this.prisma, snapshot.id, snapshot.lastAccessedAt);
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
      select: { id: true, path: true, sha: true },
      orderBy: { path: 'asc' },
    });

    const candidates = paths.filter((f) => overviewRole(f.path));
    const chosen = [
      candidates.find(
        (f) => overviewRole(f.path) === 'readme' && !f.path.includes('/'),
      ) ?? candidates.find((f) => overviewRole(f.path) === 'readme'),
      candidates.find((f) => overviewRole(f.path) === 'license'),
      candidates.find((f) => f.path === 'package.json'),
    ];
    const docs = [];
    for (const item of chosen) {
      if (!item) {
        docs.push(null);
        continue;
      }
      const content = await this.readBlob(
        repository.owner,
        repository.name,
        item.sha,
      );
      if (content === null) {
        await this.markBinary(item.id);
        docs.push(null);
      } else docs.push({ path: item.path, content });
    }
    const [readme, license, manifest] = docs;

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

  // Internal analysis path. Never trust IDs or SHAs supplied by a caller.
  async readAnalysisBatch(
    repositoryId: string,
    analysisId: string,
    files: readonly { id: string; sha: string; path: string }[],
    concurrency: number,
  ) {
    const result = new Map<string, string>();
    if (!files.length) return result;
    if (
      files.length > 20 ||
      !Number.isInteger(concurrency) ||
      concurrency < 1 ||
      concurrency > 5
    )
      throw new Error('Invalid analysis batch');
    const rows = await this.prisma.$queryRaw<
      { id: string; sha: string; path: string; owner: string; name: string }[]
    >`
      SELECT f.id,f.sha,f.path,r.owner,r.name FROM repository_files f
      JOIN repository_analyses a ON a.id=f.analysis_id
      JOIN repositories r ON r.id=a.repository_id
      WHERE a.id=${analysisId}::uuid AND r.id=${repositoryId}::uuid
      AND f.type='blob' AND f.skip_reason IS NULL
      AND f.id IN (${Prisma.join(files.map((f) => Prisma.sql`${f.id}::uuid`))})`;
    const verified = new Map(rows.map((r) => [r.id, r]));
    if (
      rows.length !== files.length ||
      files.some((f) => {
        const row = verified.get(f.id);
        return !row || row.path !== f.path || row.sha !== f.sha;
      })
    )
      throw new NotFoundException('Snapshot changed or file unavailable');
    const { owner, name } = rows[0];
    const shas = [...new Set(files.map((f) => f.sha))].sort();
    const hits = await this.prisma.$queryRaw<
      { sha: string; content: string }[]
    >`
      UPDATE blob_cache SET last_accessed_at=CURRENT_TIMESTAMP
      WHERE sha IN (${Prisma.join(shas)}) AND last_accessed_at>=${blobCutoff()}
      RETURNING sha,content`;
    const text = new Map(hits.map((h) => [h.sha, h.content]));
    const missing = shas.filter((sha) => !text.has(sha));
    const binary = new Set<string>();
    for (let i = 0; i < missing.length; i += concurrency) {
      const group = missing.slice(i, i + concurrency);
      const responses = await Promise.allSettled(
        group.map((sha) => this.github.getText(owner, name, sha)),
      );
      for (const [j, response] of responses.entries()) {
        if (response.status === 'rejected') {
          if (response.reason instanceof UnprocessableEntityException) continue;
          throw response.reason;
        }
        if (response.value === null) binary.add(group[j]);
        else text.set(group[j], response.value);
      }
    }
    const fresh = missing.filter((sha) => text.has(sha));
    if (fresh.length)
      await this.prisma.$executeRaw`
      INSERT INTO blob_cache (sha,content) VALUES
      ${Prisma.join(fresh.map((sha) => Prisma.sql`(${sha},${text.get(sha)!})`))}
      ON CONFLICT (sha) DO UPDATE SET last_accessed_at=CURRENT_TIMESTAMP`;
    if (binary.size)
      await this.prisma.repositoryFile.updateMany({
        where: {
          analysisId,
          id: { in: files.filter((f) => binary.has(f.sha)).map((f) => f.id) },
        },
        data: { skipReason: 'binary-or-invalid-utf8' },
      });
    for (const file of files) {
      const content = text.get(file.sha);
      if (content !== undefined) result.set(file.id, content);
    }
    return result;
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

    if (!file)
      throw new NotFoundException('File not found in this repository.');

    if (file.skipReason) {
      throw new UnprocessableEntityException(
        `Cannot open file: ${file.skipReason}`,
      );
    }

    const { owner, name } = file.analysis.repository;
    const content = await this.readBlob(owner, name, file.sha);
    if (content === null) {
      await this.markBinary(file.id);
      throw new UnprocessableEntityException('File is not UTF-8 text.');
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

  private markBinary(id: string) {
    return this.prisma.repositoryFile.update({
      where: { id },
      data: { skipReason: 'binary-or-invalid-utf8' },
    });
  }

  private async readBlob(owner: string, repo: string, sha: string) {
    // Only public repositories enter this service. Verify the file's snapshot first.
    const [hit] = await this.prisma.$queryRaw<{ content: string }[]>`
      UPDATE blob_cache SET last_accessed_at = CURRENT_TIMESTAMP
      WHERE sha = ${sha} AND last_accessed_at >= ${blobCutoff()}
      RETURNING content`;
    if (hit) return hit.content;
    const content = await this.github.getText(owner, repo, sha);
    if (content === null) return null;
    await this.prisma.$executeRaw`
      INSERT INTO blob_cache (sha,content) VALUES (${sha},${content})
      ON CONFLICT (sha) DO UPDATE SET last_accessed_at = CURRENT_TIMESTAMP`;
    return content;
  }
}
