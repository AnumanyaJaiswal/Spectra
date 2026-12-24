import { transient } from '../../jobs/queue.js';
import { loadCargo, type Crates } from '../parsers/rust/cargo.js';
import { loadGoModules, type GoModules } from '../parsers/go/modules.js';
import { loadPythonPackages } from '../parsers/python/packages.js';
import { jvmReport } from '../parsers/jvm/report.js';
import { loadJvmModules } from '../parsers/jvm/modules.js';
import { analysisFailure, workerDiagnostic, type Stage } from './failure.js';
import { Logger } from '@nestjs/common';
// Imported repository snapshot ka static analysis chalane, cache karne aur result database mein persist karne ke liye.
import {
  ConflictException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import { PrismaService } from '../../prisma/prisma.service.js';
import { RepositoriesService } from '../../repositories/repositories.service.js';
import { AnalysisService } from '../analysis.service.js';
import {
  ANALYSIS_LIMITS as limits,
  STATIC_ANALYSIS_VERSION,
} from '../constants/analysis.constants.js';
import type { ResolutionOptions } from '../resolution/repository-program.js';
import type { SourceFileInput } from '../types/analysis.types.js';
import { discoverPackages } from '../resolution/import-policy.js';
import { prepareGraph, replaceGraph } from './graph-store.js';

const version = STATIC_ANALYSIS_VERSION + '-graph.3';
export const leaseMs = 30 * 60 * 1000;

@Injectable()
export class SnapshotAnalysisService {
  constructor(
    private readonly db: PrismaService,
    private readonly repos: RepositoriesService,
    private readonly analyzer: AnalysisService,
  ) {}

  async run(
    repositoryId: string,
    analysisId: string,
    options: Omit<
      ResolutionOptions,
      'crates' | 'goModules' | 'pythonPackages' | 'packageScopes' | 'jvmModules'
    > = {},
    force = false,
    mode: 'direct' | 'enqueue' | 'worker' = 'direct',
    retry?: { attempt: number; maxAttempts: number },
  ) {
    const runId = randomUUID();
    const where = { id: analysisId, repositoryId };
    // Lock briefly to decide which worker may start. No network fetches here.
    const claim = await this.db.$transaction(
      async (tx) => {
        const [row] = await tx.$queryRaw<
          Pick<
            import('../../generated/prisma/client.js').RepositoryAnalysis,
            | 'commitSha'
            | 'staticAnalysisStatus'
            | 'staticAnalysisStartedAt'
            | 'staticAnalysisSummary'
            | 'staticAnalysisVersion'
          >[]
        >`
          SELECT commit_sha AS "commitSha", static_analysis_status::text AS "staticAnalysisStatus",
            static_analysis_started_at AS "staticAnalysisStartedAt",
            static_analysis_summary AS "staticAnalysisSummary", static_analysis_version AS "staticAnalysisVersion"
          FROM repository_analyses WHERE id=${analysisId}::uuid AND repository_id=${repositoryId}::uuid FOR UPDATE`;
        if (!row) throw new NotFoundException('Snapshot not found');
        const now = new Date();
        const previous = row.staticAnalysisSummary;
        const managed =
          previous &&
          typeof previous === 'object' &&
          !Array.isArray(previous) &&
          previous.httpJob === true;
        if (
          mode === 'worker' &&
          (!managed ||
            !['PENDING', 'RUNNING'].includes(row.staticAnalysisStatus))
        )
          throw new ConflictException('Job already handled');
        if (
          mode === 'enqueue' &&
          managed &&
          row.staticAnalysisStatus === 'PENDING'
        )
          return { hit: false as const, waiting: 'PENDING' as const };
        if (
          row.staticAnalysisStatus === 'RUNNING' &&
          row.staticAnalysisStartedAt &&
          now.getTime() - row.staticAnalysisStartedAt.getTime() < leaseMs
        ) {
          if (mode === 'enqueue')
            return { hit: false as const, waiting: 'RUNNING' as const };
          throw new ConflictException('Analysis already running');
        }
        const rows =
          mode === 'enqueue' && row.staticAnalysisStatus !== 'COMPLETED'
            ? []
            : await tx.repositoryFile.findMany({
                where: { analysisId, type: 'blob' },
                select: {
                  id: true,
                  path: true,
                  sha: true,
                  skipReason: true,
                  size: true,
                },
                orderBy: { path: 'asc' },
              });
        const cacheKey = createHash('sha256')
          .update(
            JSON.stringify([
              analysisId,
              row.commitSha,
              version,
              this.analyzer.getCapabilities(),
              limits,
              options,
              rows,
            ]),
          )
          .digest('hex');
        const summary = row.staticAnalysisSummary;
        if (
          !force &&
          row.staticAnalysisStatus === 'COMPLETED' &&
          row.staticAnalysisVersion === version &&
          summary &&
          typeof summary === 'object' &&
          !Array.isArray(summary) &&
          summary.cacheKey === cacheKey
        ) {
          await tx.repositoryAnalysis.updateMany({
            where,
            data: { lastAccessedAt: now },
          });
          return { hit: true as const, summary };
        }
        if (mode === 'enqueue') {
          await tx.repositoryAnalysis.updateMany({
            where,
            data: {
              staticAnalysisStatus: 'PENDING',
              staticAnalysisVersion: version,
              staticAnalysisSummary: {
                httpJob: true,
                progress: { stage: 'queued', percent: 0, attempt: 1 },
              },
              staticAnalysisStartedAt: null,
              staticAnalysisCompletedAt: null,
              staticAnalysisError: null,
              lastAccessedAt: now,
            },
          });
          return { hit: false as const, waiting: 'PENDING' as const };
        }
        await tx.repositoryAnalysis.updateMany({
          where,
          data: {
            staticAnalysisStatus: 'RUNNING',
            staticAnalysisStartedAt: now,
            staticAnalysisCompletedAt: null,
            staticAnalysisError: null,
            staticAnalysisVersion: version,
            staticAnalysisSummary: {
              runId,
              cacheKey,
              httpJob: mode === 'worker',
              progress: {
                stage: 'manifest',
                percent: 5,
                attempt: retry?.attempt ?? 1,
              },
            },
            lastAccessedAt: now,
          },
        });
        return { hit: false as const, cacheKey, rows };
      },
      { maxWait: 10000, timeout: 30000 },
    );
    if (claim.hit)
      return {
        analysisId,
        cached: true,
        status: 'COMPLETED' as const,
        summary: claim.summary,
      };
    if (claim.waiting)
      return {
        analysisId,
        cached: false,
        status: claim.waiting,
        summary: null,
      };
    const owned = {
      ...where,
      staticAnalysisStatus: 'RUNNING' as const,
      staticAnalysisSummary: { path: ['runId'], equals: runId },
    };
    const report = async (stage: string, percent: number) => {
      if (mode !== 'worker') return;
      const saved = await this.db.repositoryAnalysis.updateMany({
        where: owned,
        data: {
          staticAnalysisSummary: {
            runId,
            cacheKey: claim.cacheKey,
            httpJob: true,
            progress: { stage, percent, attempt: retry?.attempt ?? 1 },
          },
        },
      });
      if (!saved.count) throw new ConflictException('Run superseded');
    };
    let stage: Stage = 'manifest';
    try {
      const rows = claim.rows;
      const { scopes, warnings } = await discoverPackages(rows, async (id) => {
        try {
          return (await this.repos.getFile(repositoryId, id, analysisId))
            .content;
        } catch (error) {
          if (error instanceof UnprocessableEntityException) return '';
          throw error;
        }
      });
      const jvm = rows.some((r) => /\.(java|kts?)$/i.test(r.path))
        ? await loadJvmModules(rows, (batch) =>
            this.repos.readAnalysisBatch(
              repositoryId,
              analysisId,
              batch,
              limits.FILE_CONCURRENCY,
            ),
          )
        : { modules: new Map<string, Set<string>>(), warnings: [] };
      warnings.push(...jvm.warnings);
      const rust = rows.some((r) => /\.rs$/i.test(r.path))
        ? await loadCargo(rows, (batch) =>
            this.repos.readAnalysisBatch(
              repositoryId,
              analysisId,
              batch,
              limits.FILE_CONCURRENCY,
            ),
          )
        : { modules: new Map() as Crates, warnings: [] };
      warnings.push(...rust.warnings);
      const go = rows.some((r) => /\.go$/i.test(r.path))
        ? await loadGoModules(rows, (batch) =>
            this.repos.readAnalysisBatch(
              repositoryId,
              analysisId,
              batch,
              limits.FILE_CONCURRENCY,
            ),
          )
        : { modules: new Map() as GoModules, warnings: [] };
      warnings.push(...go.warnings);
      const python = rows.some((r) => /\.py$/i.test(r.path))
        ? await loadPythonPackages(rows, (batch) =>
            this.repos.readAnalysisBatch(
              repositoryId,
              analysisId,
              batch,
              limits.FILE_CONCURRENCY,
            ),
          )
        : { modules: new Map<string, Set<string>>(), warnings: [] };
      warnings.push(...python.warnings);
      stage = 'source';
      await report('source', 15);
      let lastPercent = 15;
      const inputs: SourceFileInput[] = [];
      let unsupported = 0,
        excluded = 0,
        overLimit = 0,
        unreadable = 0,
        bytes = 0;
      // Reserve only the remaining file slots. Check actual bytes again in path order.
      let cursor = 0;
      while (cursor < rows.length) {
        const batch: typeof rows = [];
        let reserved = 0;
        while (cursor < rows.length && batch.length < 20) {
          const row = rows[cursor];
          const size = row.size ?? 0;
          if (!this.analyzer.supportsFile(row.path)) unsupported++;
          else if (row.skipReason) {
            if (row.skipReason === 'binary-or-invalid-utf8') unreadable++;
            else excluded++;
          } else if (
            inputs.length >= limits.MAX_FILES_PER_ANALYSIS ||
            size > limits.MAX_FILE_SIZE ||
            bytes + size > limits.MAX_TOTAL_SOURCE_BYTES
          )
            overLimit++;
          else {
            if (
              inputs.length + batch.length >= limits.MAX_FILES_PER_ANALYSIS ||
              bytes + reserved + size > limits.MAX_TOTAL_SOURCE_BYTES
            )
              break;
            batch.push(row);
            reserved += size;
          }
          cursor++;
        }
        if (!batch.length) continue;
        const contents = await this.repos.readAnalysisBatch(
          repositoryId,
          analysisId,
          batch,
          limits.FILE_CONCURRENCY,
        );
        const percent = 15 + Math.floor((45 * cursor) / rows.length);
        if (percent - lastPercent >= 10) {
          await report('source', percent);
          lastPercent = percent;
        }
        for (const row of batch) {
          const content = contents.get(row.id);
          if (content === undefined) {
            unreadable++;
            continue;
          }
          const n = Buffer.byteLength(content, 'utf8');
          if (
            n > limits.MAX_FILE_SIZE ||
            bytes + n > limits.MAX_TOTAL_SOURCE_BYTES
          ) {
            overLimit++;
            continue;
          }
          bytes += n;
          inputs.push({
            analysisId,
            fileId: row.id,
            path: row.path,
            sha: row.sha,
            content,
          });
        }
      }
      stage = 'parser';
      await report('parser', 65);
      const { parsed, skipped } = await this.analyzer.analyzeRepository(
        inputs,
        {
          ...options,
          packageScopes: scopes,
          crates: rust.modules,
          goModules: go.modules,
          pythonPackages: python.modules,
          jvmModules: jvm.modules,
        },
      );
      const syntaxErrors = parsed.reduce(
        (total, f) =>
          total + f.diagnostics.filter((d) => d.severity === 'ERROR').length,
        0,
      );
      const status =
        warnings.length ||
        overLimit ||
        unreadable ||
        syntaxErrors ||
        skipped.length ||
        !parsed.length
          ? ('PARTIAL' as const)
          : ('COMPLETED' as const);
      stage = 'database';
      await report('database', 90);
      const graph = prepareGraph(analysisId, parsed);
      const counts = graph.counts;
      const writes =
        graph.facts.length + graph.symbols.length + graph.edges.length;
      const summary = {
        cacheKey: claim.cacheKey,
        parsed: parsed.length,
        routes: parsed.reduce((n, f) => n + (f.routes?.length ?? 0), 0),
        manifestWarnings: warnings,
        cargoManifests: rust.modules.size,
        rustDependencies: new Set(
          [...rust.modules.values()].flatMap((m) => [...m.deps]),
        ).size,
        goModules: go.modules.size,
        goDependencies: new Set(
          [...go.modules.values()].flatMap((m) => [...m.requires]),
        ).size,
        pythonDependencies: new Set(
          [...python.modules.values()].flatMap((v) => [...v]),
        ).size,
        jvm: jvmReport(parsed),
        jvmModules: jvm.modules.size,
        jvmDependencies: new Set(
          [...jvm.modules.values()].flatMap((v) => [...v]),
        ).size,
        packageScopes: scopes.size,
        assets: parsed.reduce(
          (n, f) =>
            n +
            f.relationships.filter(
              (e) => e.metadata?.classification === 'ASSET',
            ).length,
          0,
        ),
        defaultValues: parsed.reduce(
          (n, f) =>
            n + f.symbols.filter((s) => s.metadata?.synthetic === true).length,
          0,
        ),
        unsupported,
        excluded,
        overLimit,
        unreadable,
        skipped: skipped.length,
        syntaxErrors,
        ...counts,
      };
      const started = Date.now();
      Logger.debug(
        [
          analysisId,
          'graph save',
          counts.symbols,
          'symbols',
          counts.relationships,
          'relationships',
          writes,
          'batches',
        ].join(' '),
        'SnapshotAnalysisService',
      );
      const saved = await this.db.$transaction(
        async (tx) => {
          // This guarded update locks the row. A stale worker cannot replace a newer graph.
          const lock = await tx.repositoryAnalysis.updateMany({
            where: owned,
            data: { lastAccessedAt: new Date() },
          });
          if (lock.count !== 1) throw new ConflictException('Run superseded');
          await replaceGraph(tx, graph);
          await tx.repositoryAnalysis.updateMany({
            where,
            data: {
              staticAnalysisStatus: status,
              staticAnalysisCompletedAt: new Date(),
              staticAnalysisSummary: summary,
            },
          });
          return { analysisId, cached: false, status, summary };
        },
        { timeout: 60000, maxWait: 10000 },
      );
      Logger.debug(
        [analysisId, 'graph committed', Date.now() - started, 'ms'].join(' '),
        'SnapshotAnalysisService',
      );
      return saved;
    } catch (error) {
      const reason = analysisFailure(error, stage);
      Logger.error(
        [analysisId, stage, reason, workerDiagnostic(error)].join(' '),
        'SnapshotAnalysisService',
      );
      const retrying =
        mode === 'worker' &&
        retry &&
        retry.attempt < retry.maxAttempts &&
        transient(error);
      await this.db.repositoryAnalysis.updateMany({
        where: owned,
        data: retrying
          ? {
              staticAnalysisStatus: 'PENDING',
              staticAnalysisStartedAt: null,
              staticAnalysisSummary: {
                httpJob: true,
                progress: {
                  stage: 'retry',
                  percent: 0,
                  attempt: retry.attempt + 1,
                },
              },
              staticAnalysisError: reason,
            }
          : {
              staticAnalysisStatus: 'FAILED',
              staticAnalysisCompletedAt: new Date(),
              staticAnalysisError: reason,
            },
      });
      throw error;
    }
  }
}
