import { afterEach, beforeEach, vi } from 'vitest';
import { getSkipReason } from '../repositories/file-policy.js';
import { chunkText, matchFiles } from './files.js';
import { INDEX, SearchService } from './search.service.js';

const files = [
  'README.md',
  'api/.oxlintrc.json',
  'api/compose.yaml',
  'Dockerfile',
  'scripts/go.sh',
  'go.mod',
  'src/index.ts',
].map((path, i) => ({ id: 'f' + i, path, sha: 's' + i }));
const found = (q: string) => matchFiles(q, files).map((m) => m.file.path);

describe('file matching', () => {
  it('answers the reported questions from file names', () => {
    expect(found('.oxlintrc file ka kya kaam hai')).toEqual([
      'api/.oxlintrc.json',
    ]);
    expect(found('oxlintrc file ka kya kaam hai')).toEqual([
      'api/.oxlintrc.json',
    ]);
    expect(found('Docker ka kya use hai is project me')).toEqual(
      expect.arrayContaining(['Dockerfile', 'api/compose.yaml']),
    );
    expect(found('go,sh file kis liye hai')).toEqual(['scripts/go.sh']);
    expect(found('ye project kya karta hai?')).toContain('README.md');
    expect(found('login kahan hota hai')).toEqual([]);
    expect(found('What is this repo about')).toContain('README.md');
    expect(found('Kya isme docker implement hua hai')).toContain('Dockerfile');
    expect(
      matchFiles('what is this repo about', [{ path: 'api/README.md' }]),
    ).toHaveLength(1);
  });

  it('suggests entry points for a reading-order question', () => {
    for (const q of [
      'Which file should I read first?',
      'kaunsi file pehle padhu?',
      'where do I start?',
    ])
      expect(found(q)).toEqual(expect.arrayContaining(['README.md']));
    expect(found('how is a file read from GitHub?')).toEqual([]);
  });

  it('keeps shell scripts on import', () => {
    expect(
      getSkipReason({
        type: 'blob',
        mode: '100755',
        path: 'go.sh',
        sha: 'x',
        size: 10,
      }),
    ).toBeNull();
  });

  it('chunks with exact line numbers', () => {
    const chunks = chunkText(
      Array.from({ length: 100 }, (_, i) => 'l' + (i + 1)).join('\n'),
    );
    expect(chunks.map((c) => [c.startLine, c.endLine])).toEqual([
      [1, 50],
      [43, 92],
      [85, 100],
    ]);
  });
});

describe('search service', () => {
  const fetch = vi.fn();
  const vector = () =>
    Response.json({ embeddings: [{ values: Array(768).fill(0.1) }] });
  beforeEach(() => {
    vi.stubGlobal('fetch', fetch.mockReset());
    vi.stubEnv('GEMINI_API_KEY', 'test');
    INDEX.pauseMs = 0;
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  function setup(indexed = 1, content = 'a\nb') {
    const prisma = {
      repositoryFile: { findMany: vi.fn().mockResolvedValue(files) },
      codeChunk: {
        count: vi.fn().mockResolvedValue(indexed),
        findMany: vi.fn().mockResolvedValue([]),
      },
      $queryRaw: vi
        .fn()
        .mockResolvedValue([
          { fileId: 'f6', startLine: 1, endLine: 2, similarity: 0.7 },
        ]),
      $executeRaw: vi.fn(),
      $transaction: vi.fn(),
    };
    const repositories = {
      readAnalysisBatch: vi.fn(
        async (_r, _a, list: { id: string }[]) =>
          new Map(list.map((f) => [f.id, content])),
      ),
    };
    const retrieval = {
      retrieve: vi.fn().mockResolvedValue({ status: 'no_match', items: [] }),
    };
    const service = new SearchService(
      prisma as never,
      repositories as never,
      retrieval as never,
    );
    vi.spyOn(service, 'index').mockResolvedValue(undefined);
    return { service, prisma, repositories, retrieval };
  }

  it('finds code by meaning when keywords find nothing', async () => {
    fetch.mockImplementation(async () => vector());
    const result = await setup().service.retrieve(
      'r',
      'a',
      'where are secrets hidden?',
    );
    expect(result).toMatchObject({
      status: 'ok',
      items: [{ path: 'src/index.ts', endLine: 2 }],
    });
  });

  it('still answers file questions when embeddings fail', async () => {
    fetch.mockResolvedValue(new Response('{}', { status: 429 }));
    const result = await setup().service.retrieve('r', 'a', 'go.sh kya hai');
    expect(result.items.map((i) => i.path)).toEqual(['scripts/go.sh']);
  });

  it('does not search while analysis is pending', async () => {
    const { service, retrieval, prisma } = setup();
    retrieval.retrieve.mockResolvedValue({
      status: 'analysis_pending',
      items: [],
    });
    expect((await service.retrieve('r', 'a', 'go.sh')).status).toBe(
      'analysis_pending',
    );
    expect(prisma.repositoryFile.findMany).not.toHaveBeenCalled();
  });

  it('never sends a file with a secret to embeddings', async () => {
    const { service, repositories, prisma } = setup(
      0,
      'const password = "hunter2hunter2"',
    );
    vi.mocked(service.index).mockRestore();
    await service.index('r', 'a', files.slice(0, 1));
    expect(repositories.readAnalysisBatch).toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });
});
