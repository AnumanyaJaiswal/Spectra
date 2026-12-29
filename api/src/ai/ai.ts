import { Cooldowns, TemporaryFailure } from './fallback.js';
import { route, requireKey } from './adapters.js';
import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Get,
  HttpCode,
  Injectable,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { IsString, IsIn, IsOptional, IsUUID } from 'class-validator';
import { PrismaService } from '../prisma/prisma.service.js';
import { RepositoriesService } from '../repositories/repositories.service.js';
import { generate, type Sample } from './provider.js';

class RequestDto {
  @IsOptional() @IsString() expectedEngine?: string;
  @IsIn(['project', 'folder', 'file', 'function']) scope:
    'project' | 'folder' | 'file' | 'function';
  @IsIn(['BEGINNER', 'ADVANCED']) level: 'BEGINNER' | 'ADVANCED';
  @IsOptional() @IsUUID() id?: string;
}
export const SECRET_PATTERN =
  /-----BEGIN [A-Z ]*PRIVATE KEY-----|(?:sk-|ghp_|github_pat_)[A-Za-z0-9_-]{20,}|(?:password|api[_-]?key|secret|token)\s*[:=]\s*['"][^'"]{6,}['"]/i;

const kinds = ['FUNCTION', 'METHOD', 'CONSTRUCTOR'] as const;
const source = (path: string) =>
  /\.(?:[cm]?[jt]sx?|java|py|rs|go|rb|php|kt|swift|cs|cpp|c|h|scala|vue|svelte|dart|tsx)$/i.test(
    path,
  ) &&
  !/(^|\/)(\.env|secrets?\b|credentials?\b|private[-_]key\b)|\.min\./i.test(
    path,
  );
function rank(path: string) {
  return (
    (/(__tests__|tests?\/|\.(test|spec)\.)/i.test(path) ? 100 : 0) +
    (/(^|\/)(main|app|index|server|program)\./i.test(path) ? 0 : 20) +
    path.split('/').length
  );
}
export function excerpt(
  content: string,
  start: number,
  end: number,
  budget: number,
) {
  const lines: string[] = [];
  for (const line of content.split(/\r?\n/).slice(start - 1, end)) {
    if (budget <= 0 || lines.length >= 180) break;
    lines.push(line.slice(0, budget));
    budget -= line.length + 1;
  }
  return lines;
}
@Injectable()
export class AiService {
  providerStatus() {
    const { providers, expectedEngine } = route();
    const [primary, backup] = providers;
    return {
      ...primary,
      expectedEngine,
      backup: backup ?? null,
      next: providers.find((e) => !this.cooldowns.blocked(e))?.provider ?? null,
      cooldowns: providers.map((e) => ({
        provider: e.provider,
        retryAt: this.cooldowns.retryAt(e),
      })),
    };
  }
  private pending = new Map<string, Promise<unknown>>();
  private calls: number[] = [];
  constructor(
    private db: PrismaService,
    private repos: RepositoriesService,
    private cooldowns: Cooldowns = new Cooldowns(),
  ) {}
  async snapshot(repositoryId: string, id: string) {
    const s = await this.db.repositoryAnalysis.findFirst({
      where: { repositoryId, id },
      select: {
        staticAnalysisStatus: true,
        staticAnalysisCompletedAt: true,
        commitSha: true,
        repository: { select: { owner: true, name: true } },
      },
    });
    if (!s) throw new NotFoundException('Snapshot not found.');
    if (!['COMPLETED', 'PARTIAL'].includes(s.staticAnalysisStatus))
      throw new ConflictException('Finish static analysis first.');
    return s;
  }
  async functions(repo: string, analysisId: string, fileId: string) {
    await this.snapshot(repo, analysisId);
    return this.db.codeSymbol.findMany({
      where: { analysisId, fileId, kind: { in: [...kinds] } },
      select: { id: true, qualifiedName: true, startLine: true },
      orderBy: { startLine: 'asc' },
    });
  }
  async explain(repo: string, analysisId: string, d: RequestDto) {
    if ((d.scope === 'project') !== !d.id)
      throw new BadRequestException('Select one valid target.');
    const s = await this.snapshot(repo, analysisId);
    const { providers, expectedEngine } = route();
    if (d.expectedEngine !== undefined && d.expectedEngine !== expectedEngine)
      throw new ConflictException(
        'AI provider changed. Refresh before generating.',
      );

    const candidates = providers.map((active) => {
      const key = {
        analysisId,
        targetKey: d.scope + ':' + (d.id || 'root'),
        level: d.level,
        generatorKey: [
          active.provider,
          active.model,
          'v1',
          s.staticAnalysisCompletedAt?.toISOString(),
        ].join(':'),
      };

      const where = { analysisId_targetKey_level_generatorKey: key };
      return { active, key, where };
    });
    const token = JSON.stringify(candidates.map((c) => c.key));
    for (const { where } of candidates) {
      const cached = await this.db.explanation.findUnique({ where });
      if (cached) return { cached: true, result: cached.result };
    }
    const existing = this.pending.get(token);
    if (existing) return existing;

    if (candidates.every((c) => this.cooldowns.blocked(c.active))) {
      const earliest = candidates
        .map((c) => this.cooldowns.retryAt(c.active))
        .filter((t): t is string => !!t)
        .sort()[0];
      throw new ServiceUnavailableException(
        'AI providers are cooling down.' +
          (earliest ? ' Retry after ' + earliest : ' Try again shortly.'),
      );
    }
    this.calls = this.calls.filter((t) => Date.now() - t < 60000);
    if (this.calls.length >= 12 || this.pending.size >= 3)
      throw new ServiceUnavailableException('AI busy. Retry in one minute.');
    this.calls.push(Date.now());
    const task = (async () => {
      let last: TemporaryFailure | undefined;
      for (const { active, key, where } of candidates) {
        if (this.cooldowns.blocked(active)) continue;
        requireKey(active);
        const context = await this.context(
          repo,
          analysisId,
          d,
          active.provider === 'groq',
        );
        let answer;
        try {
          answer = await this.cooldowns.attempt(active, () =>
            generate(active, d.level, {
              ...context,
              status: s.staticAnalysisStatus,
            }),
          );
        } catch (error) {
          if (!(error instanceof TemporaryFailure)) throw error;
          last = error;
          continue;
        }
        const current = await this.snapshot(repo, analysisId);
        if (
          current.staticAnalysisCompletedAt?.getTime() !==
          s.staticAnalysisCompletedAt?.getTime()
        )
          throw new ConflictException('Analysis changed. Retry.');
        const result = {
          ...answer,
          ...active,
          commit: s.commitSha,
          owner: s.repository.owner,
          repo: s.repository.name,
          coverage: context.files.map((f) => ({
            path: f.path,
            start: f.start,
            end: f.start + f.lines.length - 1,
          })),
        };
        const saved = await this.db.explanation.upsert({
          where,
          create: { ...key, result },
          update: {},
        });
        return { cached: false, result: saved.result };
      }
      const times = candidates
        .map((c) => this.cooldowns.retryAt(c.active))
        .filter((x): x is string => !!x)
        .sort();
      throw new ServiceUnavailableException(
        (last?.message ?? 'AI providers are cooling down.') +
          ' No provider available.' +
          (times[0] ? ' Retry after ' + times[0] : ' Try again shortly.'),
      );
    })();
    this.pending.set(token, task);
    try {
      return await task;
    } finally {
      this.pending.delete(token);
    }
  }
  private async context(
    repo: string,
    analysisId: string,
    d: RequestDto,
    compact: boolean,
  ) {
    const { entries } = await this.repos.getTree(repo, analysisId);
    const fn =
      d.scope === 'function'
        ? await this.db.codeSymbol.findFirst({
            where: { analysisId, id: d.id, kind: { in: [...kinds] } },
            select: {
              fileId: true,
              qualifiedName: true,
              startLine: true,
              endLine: true,
            },
          })
        : null;
    const target = entries.find((f) => f.id === (fn?.fileId ?? d.id));
    if (
      (d.scope === 'function' && !fn) ||
      (d.scope !== 'project' &&
        (!target || target.type !== (d.scope === 'folder' ? 'tree' : 'blob')))
    )
      throw new NotFoundException('Target missing from snapshot.');
    const available = entries.filter(
      (f) => f.type === 'blob' && !f.skipReason && source(f.path),
    );
    const primary = available
      .filter(
        (f) =>
          !target ||
          (target.type === 'tree'
            ? f.path.startsWith(target.path + '/')
            : f.id === target.id),
      )
      .sort((a, b) => rank(a.path) - rank(b.path));
    if (!primary.length)
      throw new UnprocessableEntityException(
        'No supported source files in this selection.',
      );
    const chosen = primary.slice(0, compact ? 2 : 4);
    const links = await this.db.codeRelationship.findMany({
      where: {
        analysisId,
        source: fn ? { id: d.id } : { fileId: { in: chosen.map((f) => f.id) } },
        kind: { in: ['IMPORTS', 'CALLS', 'EXTENDS', 'INSTANTIATES'] },
        targetId: { not: null },
      },
      orderBy: { line: 'asc' },
      take: compact ? 8 : 32,
      select: {
        kind: true,
        line: true,
        source: { select: { name: true, fileId: true } },
        target: { select: { name: true, fileId: true, startLine: true } },
      },
    });
    for (const link of links) {
      const file = available.find((f) => f.id === link.target?.fileId);
      if (file && !chosen.includes(file) && chosen.length < (compact ? 3 : 6))
        chosen.push(file);
    }
    const files: Sample[] = [];
    for (const f of chosen) {
      const focus = fn && fn.fileId === f.id ? fn : null;
      const start =
        focus?.startLine ??
        (primary.includes(f)
          ? 1
          : (links.find((l) => l.target?.fileId === f.id)?.target?.startLine ??
            1));
      const { content } = await this.repos.getFile(repo, f.id, analysisId);
      const lines = excerpt(
        content,
        start,
        focus?.endLine ?? start + 179,
        compact
          ? Math.floor(5500 / chosen.length)
          : chosen.length === 1
            ? 12000
            : Math.floor(15000 / chosen.length),
      );
      const symbols = await this.db.codeSymbol.findMany({
        where: {
          analysisId,
          fileId: f.id,
          startLine: { gte: start, lt: start + lines.length },
        },
        orderBy: { startLine: 'asc' },
        take: compact ? 5 : 12,
        select: {
          name: true,
          kind: true,
          startLine: true,
          endLine: true,
          isAsync: true,
          isExported: true,
        },
      });
      files.push({ path: f.path, start, lines, symbols });
    }
    const pathOf = (id: string) => chosen.find((f) => f.id === id)?.path;
    const context = {
      scope: d.scope,
      target: target?.path ?? 'repository',
      functionName: fn?.qualifiedName,
      sourceCount: primary.length,
      paths: primary.slice(0, compact ? 20 : 60).map((f) => f.path),
      files,
      links: links.map((l) => ({
        kind: l.kind,
        from: pathOf(l.source.fileId),
        name: l.source.name,
        line: l.line,
        to: l.target && pathOf(l.target.fileId),
        target: l.target?.name,
      })),
    };
    const raw = JSON.stringify(context);
    if (
      Buffer.byteLength(raw) > (compact ? 14000 : 48000) ||
      SECRET_PATTERN.test(raw.replaceAll('\\"', '"'))
    )
      throw new UnprocessableEntityException(
        'Context too large or possible credentials detected. Select a smaller safe scope.',
      );
    return context;
  }
}
@Controller('repositories/:repo/analyses/:analysis/ai')
export class AiController {
  constructor(private ai: AiService) {}
  @Get('provider')
  async provider(
    @Param('repo', ParseUUIDPipe) repo: string,
    @Param('analysis', ParseUUIDPipe) analysis: string,
  ) {
    await this.ai.snapshot(repo, analysis);
    return this.ai.providerStatus();
  }
  @Get('functions/:file')
  functions(
    @Param('repo', ParseUUIDPipe) repo: string,
    @Param('analysis', ParseUUIDPipe) analysis: string,
    @Param('file', ParseUUIDPipe) file: string,
  ) {
    return this.ai.functions(repo, analysis, file);
  }
  @Post('explain')
  @HttpCode(200)
  explain(
    @Param('repo', ParseUUIDPipe) repo: string,
    @Param('analysis', ParseUUIDPipe) analysis: string,
    @Body() dto: RequestDto,
  ) {
    return this.ai.explain(repo, analysis, dto);
  }
}