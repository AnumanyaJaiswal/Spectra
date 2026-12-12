import { touchSnapshot } from '../repositories/storage.js';
import {
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { posix } from 'node:path';
import { PrismaService } from '../prisma/prisma.service.js';
import { RepositoriesService } from '../repositories/repositories.service.js';
import { getSkipReason } from '../repositories/file-policy.js';
import { classify, owningRoot } from './file-classifier.js';
import { inspectPackage } from './entry-point-detector.js';

import { manifestKinds } from './manifest-detector.js';

@Injectable()
export class ScannerService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly repos: RepositoriesService,
  ) {}

  private async snapshot(repositoryId: string, analysisId: string) {
    const row = await this.prisma.repositoryAnalysis.findFirst({
      where: { id: analysisId, repositoryId },
      select: { id: true, commitSha: true, scanReport: true, lastAccessedAt: true },
    });
    if (!row)
      throw new NotFoundException('Snapshot not found in this repository.');
    await touchSnapshot(this.prisma, row.id, row.lastAccessedAt);
    return row;
  }

  async get(repositoryId: string, analysisId: string) {
    const row = await this.snapshot(repositoryId, analysisId);
    if (row.scanReport === null)
      throw new NotFoundException('Run the scan first.');
    return { analysisId, commitSha: row.commitSha, report: row.scanReport };
  }

  async scan(repositoryId: string, analysisId: string) {
    const row = await this.snapshot(repositoryId, analysisId);
    const files = await this.prisma.repositoryFile.findMany({
      where: { analysisId, type: 'blob' },
      orderBy: { path: 'asc' },
      select: {
        id: true,
        path: true,
        type: true,
        mode: true,
        sha: true,
        size: true,
        skipReason: true,
        language: true,
      },
    });
    const ids = new Map<string, string>();
    const roots = new Set<string>();
    const changes = new Map<
      string,
      { before: string | null; after: string | null; ids: string[] }
    >();
    const languageChanges = new Map<string | null, string[]>();
    for (const file of files) {
      let reason = file.skipReason;
      if (reason !== 'binary-or-invalid-utf8') {
        reason = getSkipReason({
          ...file,
          mode: file.mode ?? '',
          size: file.size ?? undefined,
        });
      }
      if (file.skipReason !== reason) {
        const key = JSON.stringify([file.skipReason, reason]);
        const change = changes.get(key) ?? {
          before: file.skipReason,
          after: reason,
          ids: [] as string[],
        };
        change.ids.push(file.id);
        changes.set(key, change);
      }
      const flags = classify(file.path);
      const eligible = reason === null && !flags.generated;
      const language = eligible ? flags.language : null;
      if (language !== file.language) {
        const group = languageChanges.get(language) ?? [];
        group.push(file.id);
        languageChanges.set(language, group);
      }
      if (!eligible) continue;
      ids.set(file.path, file.id);
      if (manifestKinds.has(posix.basename(file.path)))
        roots.add(posix.dirname(file.path));
    }

    // Refresh persisted policy before getFile() checks it. Preserve a concurrent binary verdict.
    if (changes.size) {
      await this.prisma.$transaction(
        [...changes.values()].map((change) =>
          this.prisma.repositoryFile.updateMany({
            where: {
              analysisId,
              id: { in: change.ids },
              skipReason: change.before,
            },
            data: { skipReason: change.after },
          }),
        ),
      );
    }

    const groups = new Map<string, string[]>();
    const configPaths: string[] = [],
      testPaths: string[] = [];
    for (const path of ids.keys()) {
      const root = owningRoot(path, roots);
      const group = groups.get(root) ?? [];
      group.push(path);
      groups.set(root, group);
      const flags = classify(path);
      if (flags.config) configPaths.push(path);
      if (flags.test) testPaths.push(path);
    }
    const warnings: string[] = [];
    const read = async (path: string) => {
      const id = ids.get(path);
      if (!id) return null;
      try {
        return (await this.repos.getFile(repositoryId, id, analysisId)).content;
      } catch (error) {
        if (!(error instanceof UnprocessableEntityException)) throw error;
        warnings.push('Could not read ' + path);
        return null;
      }
    };
    const packages = [];
    for (const [root, paths] of groups)
      packages.push(await inspectPackage(root, paths, read));
    const report = { packages, configPaths, testPaths, warnings };
    const writes = [...languageChanges].map(([language, changedIds]) =>
      this.prisma.repositoryFile.updateMany({
        where: {
          analysisId,
          id: { in: changedIds },
          ...(language ? { skipReason: null } : {}),
        },
        data: { language },
      }),
    );
    await this.prisma.$transaction([
      ...writes,
      this.prisma.repositoryAnalysis.update({
        where: { id: analysisId },
        data: { scanReport: report },
        select: { id: true },
      }),
    ]);
    return { analysisId, commitSha: row.commitSha, report };
  }
}