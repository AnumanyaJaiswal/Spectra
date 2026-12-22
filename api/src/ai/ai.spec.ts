import { it, expect, vi, afterEach } from 'vitest';
import { AiService, excerpt } from './ai.js';
import { validate } from './provider.js';
const path = 'src/main.ts';
const answer = {
  purpose: 'Start',
  simpleExplanation: 'Runs main',
  responsibilities: ['start'],
  functions: [],
  readingOrder: [{ path, reason: 'entry' }],
  references: [{ path, line: 2, reason: 'call' }],
};
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});
function setup() {
  const cache = new Map();
  const db = {
    repositoryAnalysis: {
      findFirst: async ({ where }: any) =>
        where.repositoryId === 'repo'
          ? {
              staticAnalysisStatus: 'COMPLETED',
              repository: { name: 'example', owner: 'owner' },
              commitSha: 'abc',
            }
          : null,
    },
    explanation: {
      findUnique: async ({ where }: any) => cache.get(JSON.stringify(where)),
      upsert: async ({ where, create }: any) => {
        cache.set(JSON.stringify(where), create);
        return create;
      },
    },
    codeSymbol: {
      findFirst: async () => ({
        fileId: 'file',
        startLine: 2,
        endLine: 2,
        qualifiedName: 'main',
      }),
      findMany: async () => [{ name: 'main' }],
    },
    codeRelationship: {
      findMany: async () => [
        {
          kind: 'CALLS',
          source: { fileId: 'file' },
          target: { fileId: 'helper', startLine: 1 },
        },
      ],
    },
  };
  const repos = {
    getTree: async () => ({
      entries: [
        { path: 'src', type: 'tree', id: 'dir' },
        { path, type: 'blob', id: 'file' },
        { path: 'lib/help.ts', type: 'blob', id: 'helper' },
      ],
    }),
    getFile: vi.fn(async () => ({
      content: '// header\nfunction main(){help()}',
    })),
  };
  const send = vi.fn(async (_url: string, _options: RequestInit) =>
    Response.json({
      choices: [
        { finish_reason: 'stop', message: { content: JSON.stringify(answer) } },
      ],
    }),
  );
  vi.stubEnv('OPENAI_API_KEY', 'fake');
  vi.stubGlobal('fetch', send);
  return {
    service: new AiService(db as never, repos as never),
    send,
    cache,
    repos,
  };
}
const project = { scope: 'project', level: 'BEGINNER' } as const;
it('deduplicates concurrent work and reads cached answers before source', async () => {
  const { service, send, repos } = setup();
  const run = () => service.explain('repo', 'a', project);
  await Promise.all([run(), run()]);
  expect(await run()).toMatchObject({ cached: true });
  expect(send).toHaveBeenCalledTimes(1);
  expect(repos.getFile).toHaveBeenCalledTimes(2);
  await service.explain('repo', 'a', { ...project, level: 'ADVANCED' });
  await service.explain('repo', 'b', project);
  expect(send).toHaveBeenCalledTimes(3);
});
it.each([
  ['folder', 'dir'],
  ['file', 'file'],
  ['function', 'fn'],
] as const)('uses AST and related source for %s', async (scope, id) => {
  const { service, send } = setup();
  await service.explain('repo', 'a', { ...project, scope, id });
  const input = JSON.parse(
    JSON.parse(String(send.mock.calls[0][1].body)).messages[1].content,
  );
  expect(input.files[1].path).toBe('lib/help.ts');
  expect(input.files[0].symbols[0].name).toBe('main');
  if (scope === 'function') expect(input.files[0].start).toBe(2);
});
it('blocks wrong repository before cache', async () => {
  const { service, send } = setup();
  await expect(service.explain('other', 'a', project)).rejects.toThrow();
  expect(send).not.toHaveBeenCalled();
});
it('does not store broken output', async () => {
  const { service, send, cache } = setup();
  send.mockResolvedValueOnce(Response.json({ choices: [] }));
  await expect(service.explain('repo', 'a', project)).rejects.toThrow();
  expect(cache.size).toBe(0);
});
it('rejects fabricated lines', () =>
  expect(() =>
    validate(answer, [{ path, start: 3, lines: ['x'], symbols: [] }]),
  ).toThrow());
it('bounds long lines', () =>
  expect(excerpt('abc\ndefg', 2, 2, 3)).toEqual(['def']));
it('blocks likely credentials', async () => {
  const { service, repos, send } = setup();
  repos.getFile.mockResolvedValue({ content: 'const password = "verysecret"' });
  await expect(service.explain('repo', 'a', project)).rejects.toThrow(
    /credentials/,
  );
  expect(send).not.toHaveBeenCalled();
});
