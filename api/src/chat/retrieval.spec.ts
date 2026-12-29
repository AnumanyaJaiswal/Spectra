import { NotFoundException } from '@nestjs/common';
import { vi } from 'vitest';
import { queryTerms, sourceLines } from './ranking.js';
import { LIMITS, RetrievalService } from './retrieval.service.js';

const symbol = (
  id: string,
  name: string,
  path: string,
  startLine = 1,
  endLine = 3,
) => ({
  id,
  name,
  qualifiedName: name,
  kind: 'FUNCTION',
  startLine,
  endLine,
  file: { id: 'f-' + path, path, sha: 's-' + path },
});

function setup(rows: ReturnType<typeof symbol>[], status = 'COMPLETED') {
  const prisma = {
    repositoryAnalysis: {
      findFirst: vi.fn().mockResolvedValue({
        id: 'a',
        commitSha: 'c1',
        staticAnalysisStatus: status,
        staticAnalysisSummary: null,
        lastAccessedAt: new Date(),
      }),
    },
    codeSymbol: { findMany: vi.fn().mockResolvedValue(rows) },
    codeRelationship: { findMany: vi.fn().mockResolvedValue([]) },
  };
  const readAnalysisBatch = vi.fn(
    async (_r: string, _a: string, files: { id: string }[]) =>
      new Map(files.map((f) => [f.id, 'one\r\ntwo\r\nthree\r\n'])),
  );
  const service = new RetrievalService(
    prisma as never,
    { readAnalysisBatch } as never,
  );
  return { service, prisma, readAnalysisBatch };
}
const ask = (s: RetrievalService, q = 'Where is importRepository?') =>
  s.retrieve('r', 'a', q);

describe('retrieval', () => {
  it('splits identifiers and ignores Hinglish filler', () => {
    expect(queryTerms('importRepository kahan hai?').terms).toEqual([
      'import',
      'repository',
    ]);
  });

  it('ranks the declaration above incidental and test matches', async () => {
    const { service } = setup([
      symbol('1', 'formatImport', 'src/util.ts'),
      symbol('2', 'importRepository', 'src/a.spec.ts'),
      symbol('3', 'importRepository', 'src/service.ts'),
    ]);
    expect((await ask(service)).items[0].path).toBe('src/service.ts');
  });

  it('returns valid CRLF ranges in a stable order', async () => {
    const { service } = setup([symbol('1', 'importRepository', 'a.ts', 2, 99)]);
    const first = await ask(service);
    expect(first.items[0]).toMatchObject({
      startLine: 2,
      endLine: 3,
      snippet: 'two\nthree',
    });
    expect(await ask(service)).toEqual(first);
    expect(sourceLines('a\nb')).toEqual(['a', 'b']);
  });

  it('merges overlaps and bounds files', async () => {
    const { service, readAnalysisBatch } = setup([
      symbol('1', 'importRepository', 'a.ts', 1, 2),
      symbol('2', 'importRepository', 'a.ts', 2, 3),
      ...Array.from({ length: 12 }, (_, i) =>
        symbol('x' + i, 'importThing', `z${i}.ts`),
      ),
    ]);
    const { items } = await ask(service);
    expect(items.filter((i) => i.path === 'a.ts')).toHaveLength(1);
    expect(readAnalysisBatch.mock.calls[0][2]).toHaveLength(LIMITS.files);
  });

  it('rejects a mismatched repository before reading source', async () => {
    const { service, prisma, readAnalysisBatch } = setup([]);
    prisma.repositoryAnalysis.findFirst.mockResolvedValue(null);
    await expect(ask(service)).rejects.toThrow(NotFoundException);
    expect(prisma.codeSymbol.findMany).not.toHaveBeenCalled();
    expect(readAnalysisBatch).not.toHaveBeenCalled();
  });

  it('scopes candidates to the snapshot and skips blocked files', async () => {
    const { service, prisma } = setup([]);
    await ask(service);
    expect(prisma.codeSymbol.findMany.mock.calls[0][0].where).toMatchObject({
      analysisId: 'a',
      file: { analysisId: 'a', skipReason: null },
    });
  });

  it.each([
    ['PENDING', 'analysis_pending'],
    ['FAILED', 'analysis_failed'],
    ['COMPLETED', 'no_match'],
  ])('reports %s without reading source', async (status, expected) => {
    const { service, readAnalysisBatch } = setup([], status);
    expect((await ask(service)).status).toBe(expected);
    expect(readAnalysisBatch).not.toHaveBeenCalled();
  });

  it('never invents a snippet when source is unavailable', async () => {
    const { service, readAnalysisBatch } = setup([
      symbol('1', 'importRepository', 'a.ts'),
    ]);
    readAnalysisBatch.mockRejectedValue(new Error('down'));
    expect(await ask(service)).toMatchObject({
      status: 'source_unavailable',
      items: [],
    });
  });
});