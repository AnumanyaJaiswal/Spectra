import { createHash } from 'node:crypto';
import { Injectable, NotFoundException } from '@nestjs/common';
import { readRoutes } from '../analysis/routes/read-routes.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { RepositoriesService } from '../repositories/repositories.service.js';
import { touchSnapshot } from '../repositories/storage.js';
import {
  compareRanked,
  queryTerms,
  scoreCandidate,
  sourceLines,
  type Candidate,
  type Ranked,
  type RouteMatch,
} from './ranking.js';

export const LIMITS = {
  question: 500,
  perTerm: 200,
  items: 8,
  files: 6,
  lines: 80,
  characters: 16000,
};

// Ek individual code snippet ka type
export interface EvidenceItem {
  id: string;
  fileId: string;
  path: string;
  startLine: number; // 1-based, inclusive (Monaco)
  endLine: number;
  snippet: string;
  reasons: string[];
  score: number;
}

// final retreval result ka type
export interface Evidence {
  status:
    | 'ok'
    | 'analysis_pending'
    | 'analysis_failed'
    | 'no_match'
    | 'source_unavailable';
  repositoryId: string;
  analysisId: string;
  commitSha: string;
  partialAnalysis: boolean;
  items: EvidenceItem[];
}

const select = {
  id: true,
  name: true,
  qualifiedName: true,
  kind: true,
  startLine: true,
  endLine: true,
  file: { select: { id: true, path: true, sha: true } },
} as const;

@Injectable()
export class RetrievalService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly repositories: RepositoriesService,
  ) {}

  async retrieve(
    repositoryId: string,
    analysisId: string,
    question: string,
  ): Promise<Evidence> {
    const snapshot = await this.prisma.repositoryAnalysis.findFirst({
      where: { id: analysisId, repositoryId },
    });
    if (!snapshot)
      throw new NotFoundException('Repository snapshot not found.');
    await touchSnapshot(this.prisma, snapshot.id, snapshot.lastAccessedAt);

    const result = (
      status: Evidence['status'],
      items: EvidenceItem[] = [],
    ): Evidence => ({
      status,
      repositoryId,
      analysisId,
      commitSha: snapshot.commitSha,
      partialAnalysis: snapshot.staticAnalysisStatus === 'PARTIAL',
      items,
    });

    if (snapshot.staticAnalysisStatus === 'FAILED')
      return result('analysis_failed');
    if (!['COMPLETED', 'PARTIAL'].includes(snapshot.staticAnalysisStatus))
      return result('analysis_pending');

    const query = queryTerms(question.slice(0, LIMITS.question));
    if (!query.terms.length) return result('no_match');

    const ranked = await this.rank(
      repositoryId,
      analysisId,
      query,
      snapshot.staticAnalysisSummary,
    );
    if (!ranked.length) return result('no_match');

    const files = new Map<string, Candidate['file']>();
    for (const { symbol } of ranked) {
      if (files.size === LIMITS.files) break;
      files.set(symbol.file.id, symbol.file);
    }
    let sources: Map<string, string>;
    try {
      sources = await this.repositories.readAnalysisBatch(
        repositoryId,
        analysisId,
        [...files.values()],
        2,
      );
    } catch {
      return result('source_unavailable');
    }

    const items = this.snippets(analysisId, ranked, sources);
    return items.length ? result('ok', items) : result('source_unavailable');
  }

  private async rank(
    repositoryId: string,
    analysisId: string,
    query: ReturnType<typeof queryTerms>,
    summary: unknown,
  ): Promise<Ranked[]> {
    const where = {
      analysisId,
      file: { analysisId, type: 'blob', skipReason: null },
    };
    const has = (value: string) => ({
      contains: value,
      mode: 'insensitive' as const,
    });
    const search = (OR: object[]) =>
      this.prisma.codeSymbol.findMany({
        where: { ...where, OR },
        select,
        orderBy: [{ qualifiedName: 'asc' }, { id: 'asc' }],
        take: LIMITS.perTerm,
      });

    // Exact identifiers get their own query so common words cannot crowd them out.
    const queries = query.terms.map((term) =>
      search([
        { name: has(term) },
        { qualifiedName: has(term) },
        { file: { path: has(term) } },
      ]),
    );
    if (query.identifiers.size)
      queries.push(
        search(
          [...query.identifiers].map((id) => ({
            name: { equals: id, mode: 'insensitive' as const },
          })),
        ),
      );

    const routes = new Map<string, RouteMatch>();
    if (summary && typeof summary === 'object' && 'routes' in summary) {
      const found = await readRoutes(this.prisma, repositoryId, analysisId);
      for (const route of found.routes)
        if (route.handlerId) routes.set(route.handlerId, route);
      const handlers = [...routes]
        .filter(([, route]) => {
          const text = `${route.method} ${route.path ?? ''}`.toLowerCase();
          return query.terms.some((term) => text.includes(term));
        })
        .map(([id]) => id)
        .slice(0, LIMITS.perTerm);
      if (handlers.length) queries.push(search([{ id: { in: handlers } }]));
    }

    const symbols = new Map<string, Candidate>();
    for (const rows of await Promise.all(queries))
      for (const row of rows) symbols.set(row.id, row);

    const ranked = new Map<string, Ranked>();
    for (const symbol of symbols.values()) {
      const match = scoreCandidate(symbol, query, routes.get(symbol.id));
      if (match.score > 0) ranked.set(symbol.id, match);
    }
    await this.addNeighbours(analysisId, ranked, where);
    return [...ranked.values()].sort(compareRanked);
  }

  // Resolved calls only: unresolved or inferred links are not evidence.
  private async addNeighbours(
    analysisId: string,
    ranked: Map<string, Ranked>,
    where: object,
  ) {
    const seeds = [...ranked.values()].sort(compareRanked).slice(0, 3);
    if (!seeds.length) return;
    const ids = seeds.map((s) => s.symbol.id);
    const edges = await this.prisma.codeRelationship.findMany({
      where: {
        analysisId,
        kind: 'CALLS',
        resolution: 'RESOLVED',
        OR: [{ sourceId: { in: ids } }, { targetId: { in: ids } }],
      },
      select: { sourceId: true, targetId: true },
      orderBy: [{ sourceId: 'asc' }, { targetId: 'asc' }],
      take: 100,
    });
    const links = new Map<string, { score: number; reason: string }>();
    for (const edge of edges) {
      for (const seed of seeds) {
        const id = seed.symbol.id;
        const other =
          edge.sourceId === id
            ? edge.targetId
            : edge.targetId === id
              ? edge.sourceId
              : null;
        if (!other || other === id) continue;
        const score = seed.score * 0.4;
        const verb = edge.sourceId === id ? 'called by' : 'calls';
        if (score > (links.get(other)?.score ?? 0))
          links.set(other, {
            score,
            reason: `${verb} ${seed.symbol.qualifiedName}`,
          });
      }
    }
    if (!links.size) return;
    const rows = await this.prisma.codeSymbol.findMany({
      where: { ...where, id: { in: [...links.keys()] } },
      select,
    });
    for (const symbol of rows) {
      const link = links.get(symbol.id)!;
      const current = ranked.get(symbol.id);
      ranked.set(symbol.id, {
        symbol,
        score: (current?.score ?? 0) + link.score,
        reasons: [...(current?.reasons ?? []), link.reason],
      });
    }
  }

  // poori file dene ke bajay sirf zaroori context, taaki chat ko jawab ke liye useful code mil sake
  private snippets(
    analysisId: string,
    ranked: Ranked[],
    sources: Map<string, string>,
  ): EvidenceItem[] {
    const lines = new Map(
      [...sources].map(([id, text]) => [id, sourceLines(text)]),
    );
    const picked: (Ranked & { start: number; end: number })[] = [];
    for (const match of ranked) {
      const file = lines.get(match.symbol.file.id);
      const start = match.symbol.startLine;
      if (!file || start < 1 || start > file.length) continue;
      const end = Math.min(
        match.symbol.endLine,
        file.length,
        start + LIMITS.lines - 1,
      );
      const overlap = picked.find(
        (p) =>
          p.symbol.file.id === match.symbol.file.id &&
          start <= p.end &&
          end >= p.start,
      );
      if (overlap) {
        const from = Math.min(start, overlap.start);
        const to = Math.max(end, overlap.end);
        // Merge small overlaps. A large container keeps only the better match.
        if (to - from < LIMITS.lines) {
          overlap.start = from;
          overlap.end = to;
          overlap.reasons = [
            ...new Set([...overlap.reasons, ...match.reasons]),
          ];
        }
        continue;
      }
      if (picked.length < LIMITS.items) picked.push({ ...match, start, end });
    }

    const items: EvidenceItem[] = [];
    let total = 0;
    for (const p of picked) {
      const { id: fileId, path } = p.symbol.file;
      const snippet = lines
        .get(fileId)!
        .slice(p.start - 1, p.end)
        .join('\n');
      if (total + snippet.length > LIMITS.characters) continue;
      total += snippet.length;
      items.push({
        id: createHash('sha256')
          .update(`${analysisId}:${fileId}:${p.start}:${p.end}`)
          .digest('hex')
          .slice(0, 16),
        fileId,
        path,
        startLine: p.start,
        endLine: p.end,
        snippet,
        reasons: p.reasons,
        score: p.score,
      });
    }
    return items;
  }
}