// Ye poore hybrid search system ka brain hai.

// Iske responsibilities:
// - File name matching.
// - Semantic search execute karna.
// - Keyword search ke results merge karna.
// - Relevant source code retrieve karna.
// - Background mein repository indexing karna.

import { createHash, randomUUID } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import { SECRET_PATTERN } from '../ai/ai.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { RepositoriesService } from '../repositories/repositories.service.js';
import { embed, embeddingsEnabled, INDEX_KEY } from './embeddings.js';
import { chunkText, FILE_LINES, matchFiles } from './files.js';
import { sourceLines } from './ranking.js';
import {
  LIMITS,
  RetrievalService,
  type Evidence,
  type EvidenceItem,
} from './retrieval.service.js';

// Ye object indexing aur semantic search ki settings rakhta hai.
export const INDEX = {
  batch: 20,
  pauseMs: 15000,
  maxChunks: 600,
  minSimilarity: 0.3,
};

type SourceFile = { id: string; path: string; sha: string };
type Range = {
  file: SourceFile;
  startLine: number;
  endLine: number;
  score: number;
  reason: string;
};

@Injectable()
export class SearchService {
  private readonly logger = new Logger(SearchService.name); // Errors aur warnings log karne ke liye.
  private readonly indexing = new Set<string>(); // Ye track karta hai ki kaunse analysis ki indexing already chal rahi hai.
  private readonly retryAfter = new Map<string, number>(); // Ye track karta hai ki failed indexing ko dobara kab try karna hai.

  constructor(
    private readonly prisma: PrismaService,
    private readonly repositories: RepositoriesService,
    private readonly retrieval: RetrievalService,
  ) {}

  // Jab user chatbot mein question poochta hai, toh ye method call hota hai.
  async retrieve(
    repositoryId: string,
    analysisId: string,
    question: string,
  ): Promise<Evidence> {

    // 1.Sabse pehle existing keyword-based retrieval system execute hota hai.
    const keyword = await this.retrieval.retrieve(
      repositoryId,
      analysisId,
      question,
    );
    if (keyword.status === 'analysis_pending' || keyword.status === 'analysis_failed')
      return keyword;

    const files = await this.prisma.repositoryFile.findMany({
      where: { analysisId, type: 'blob', skipReason: null },
      select: { id: true, path: true, sha: true },
      orderBy: { path: 'asc' },
    });

    // 2.Filename Matching
    const named: Range[] = matchFiles(question, files).map((m) => ({
      file: m.file,
      startLine: 1,
      endLine: FILE_LINES,
      score: m.score,
      reason: m.reason,
    }));

    // 3.Semantic Search
    const similar = await this.semantic(analysisId, question, files);
    // Runs in the background, so the first question never waits for it.
    void this.index(repositoryId, analysisId, files);

    // Yahan read() method do baar call hota hai:
    // 1. named ke liye: Filename matching se mili files.
    // 2. similar ke liye: Semantic search se mile code chunks

    let namedItems: EvidenceItem[] = [];
    let similarItems: EvidenceItem[] = [];
    try {
      namedItems = await this.read(repositoryId, analysisId, named);
      similarItems = await this.read(repositoryId, analysisId, similar);
    } catch {
      this.logger.warn('Source for file or semantic matches is unavailable.');
    }

    // Search results merge karna
    // Named files first, then semantic and keyword results take turns.
    const ordered = [...namedItems];
    for (let i = 0; i < LIMITS.items; i++)
      for (const item of [similarItems[i], keyword.items[i]])
        if (item) ordered.push(item);

    // Duplicate/overlapping snippets remove karna
    const items: EvidenceItem[] = [];
    for (const item of ordered) {
      const overlaps = items.some(
        (p) =>
          p.fileId === item.fileId &&
          item.startLine <= p.endLine &&
          item.endLine >= p.startLine,
      );
      if (!overlaps && items.length < LIMITS.items) items.push(item);
    }
    return items.length ? { ...keyword, status: 'ok', items } : keyword;
  }

  private async semantic(
    analysisId: string,
    question: string,
    files: SourceFile[],
  ): Promise<Range[]> {
    if (!embeddingsEnabled()) return [];
    try {
      const indexed = await this.prisma.codeChunk.count({
        where: { indexKey: INDEX_KEY, file: { analysisId } },
      });
      if (!indexed) return [];
      const [vector] = await embed([
        `task: code retrieval | query: ${question.slice(0, LIMITS.question)}`,
      ]);
      const value = JSON.stringify(vector);
      const rows = await this.prisma.$queryRaw<
        {
          fileId: string;
          startLine: number;
          endLine: number;
          similarity: number;
        }[]
      >`SELECT c.file_id AS "fileId", c.start_line AS "startLine", c.end_line AS "endLine",
          1 - (c.embedding <=> ${value}::vector) AS similarity
        FROM code_chunks c JOIN repository_files f ON f.id = c.file_id
        WHERE f.analysis_id = ${analysisId}::uuid AND f.skip_reason IS NULL
          AND c.index_key = ${INDEX_KEY}
        ORDER BY c.embedding <=> ${value}::vector LIMIT 6`;
      const byId = new Map(files.map((f) => [f.id, f]));
      return rows
        .filter(
          (r) => r.similarity >= INDEX.minSimilarity && byId.has(r.fileId),
        )
        .map((r) => ({
          file: byId.get(r.fileId)!,
          startLine: r.startLine,
          endLine: r.endLine,
          score: r.similarity * 100,
          reason: 'semantic match',
        }));
    } catch {
      this.logger.warn('Semantic search unavailable. Using keyword search.');
      return [];
    }
  }

  private async read(
    repositoryId: string,
    analysisId: string,
    ranges: Range[],
  ): Promise<EvidenceItem[]> {
    if (!ranges.length) return [];
    const unique = [
      ...new Map(ranges.map((r) => [r.file.id, r.file])).values(),
    ];
    const sources = await this.repositories.readAnalysisBatch(
      repositoryId,
      analysisId,
      unique,
      2,
    );
    return ranges.flatMap((range) => {
      const content = sources.get(range.file.id);
      if (content === undefined) return [];
      const lines = sourceLines(content).slice(
        range.startLine - 1,
        range.endLine,
      );
      if (!lines.join('').trim()) return [];
      const endLine = range.startLine + lines.length - 1;
      return [
        {
          id: createHash('sha256')
            .update(
              `${analysisId}:${range.file.id}:${range.startLine}:${endLine}`,
            )
            .digest('hex')
            .slice(0, 16),
          fileId: range.file.id,
          path: range.file.path,
          startLine: range.startLine,
          endLine,
          snippet: lines.join('\n'),
          reasons: [range.reason],
          score: range.score,
        },
      ];
    });
  }

  // Resumable: files that already have chunks are skipped.
  async index(repositoryId: string, analysisId: string, files: SourceFile[]) {
    if (
      !embeddingsEnabled() ||
      this.indexing.has(analysisId) ||
      Date.now() < (this.retryAfter.get(analysisId) ?? 0)
    )
      return;
    this.indexing.add(analysisId);
    try {
      const done = await this.prisma.codeChunk.findMany({
        where: { indexKey: INDEX_KEY, file: { analysisId } },
        select: { fileId: true },
      });
      const seen = new Set(done.map((c) => c.fileId));
      let total = done.length;
      const isTest = (p: string) => /(^|\/)tests?\/|\.(spec|test)\./i.test(p);
      const todo = files
        .filter((f) => !seen.has(f.id))
        .sort((a, b) => Number(isTest(a.path)) - Number(isTest(b.path)));

      for (const file of todo) {
        if (total >= INDEX.maxChunks) break;
        const sources = await this.repositories.readAnalysisBatch(
          repositoryId,
          analysisId,
          [file],
          1,
        );
        const content = sources.get(file.id);
        if (content === undefined || SECRET_PATTERN.test(content)) continue;
        const chunks = chunkText(content).slice(0, INDEX.maxChunks - total);
        if (!chunks.length) continue;
        const vectors: number[][] = [];
        for (let i = 0; i < chunks.length; i += INDEX.batch) {
          const part = chunks.slice(i, i + INDEX.batch);
          vectors.push(
            ...(await embed(
              part.map((c) => `title: ${file.path} | text: ${c.text}`),
            )),
          );
          // Spread calls to stay inside free-tier rate limits.
          await new Promise((r) =>
            setTimeout(r, (INDEX.pauseMs * part.length) / INDEX.batch),
          );
        }
        // One transaction per file, so a file is never half indexed.
        await this.prisma.$transaction(
          chunks.map(
            (c, ordinal) =>
              this.prisma.$executeRaw`INSERT INTO code_chunks
                (id, file_id, ordinal, start_line, end_line, text, index_key, embedding)
                VALUES (${randomUUID()}::uuid, ${file.id}::uuid, ${ordinal}, ${c.startLine},
                  ${c.endLine}, ${c.text}, ${INDEX_KEY}, ${JSON.stringify(vectors[ordinal])}::vector)
                ON CONFLICT (file_id, index_key, ordinal) DO NOTHING`,
          ),
        );
        total += chunks.length;
      }
    } catch (error) {
      this.retryAfter.set(analysisId, Date.now() + 60000);
      this.logger.warn(
        `Indexing paused: ${error instanceof Error ? error.message.slice(0, 80) : 'error'}`,
      );
    } finally {
      this.indexing.delete(analysisId);
    }
  }
}