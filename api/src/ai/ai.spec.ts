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
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});
function setup() {
  vi.stubEnv('AI_AUTO_FALLBACK', 'false');
  vi.stubEnv('AI_FALLBACK_PROVIDER', 'groq');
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
  const send = vi.fn(async (_url: string, options: RequestInit) => {
    const request = JSON.parse(String(options.body));
    if (request.model) {
      const citation =
        request.response_format.json_schema.schema.properties.references.items
          .properties.citation.enum[0];
      return Response.json({
        choices: [
          {
            finish_reason: 'stop',
            message: {
              content: JSON.stringify({
                ...answer,
                references: [{ citation, reason: 'call' }],
              }),
            },
          },
        ],
      });
    }
    return Response.json({
      choices: [
        { finish_reason: 'stop', message: { content: JSON.stringify(answer) } },
      ],
    });
  });
  vi.stubEnv('AI_PROVIDER', 'groq');
  vi.stubEnv('GROQ_API_KEY', 'fake');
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

function geminiReply() {
  return Response.json({
    candidates: [
      {
        finishReason: 'STOP',
        content: {
          parts: [
            { thought: true, text: 'ignore' },
            { text: JSON.stringify(answer) },
          ],
        },
      },
    ],
  });
}
it('defaults to Gemini and sends a schema and only the Gemini key', async () => {
  const { service, send } = setup();
  vi.stubEnv('AI_PROVIDER', undefined);
  vi.stubEnv('GEMINI_MODEL', undefined);
  vi.stubEnv('GEMINI_API_KEY', 'google-test');
  send.mockResolvedValueOnce(geminiReply());
  expect(await service.explain('repo', 'a', project)).toMatchObject({
    result: { provider: 'gemini', model: 'gemini-3.1-flash-lite' },
  });
  const [url, opt] = send.mock.calls[0];
  expect(url).toBe(
    'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.1-flash-lite:generateContent',
  );
  expect(opt.headers).toEqual({
    'x-goog-api-key': 'google-test',
    'Content-Type': 'application/json',
  });
  const body = JSON.parse(String(opt.body));
  expect(body.generationConfig.responseJsonSchema.required).toContain(
    'references',
  );
  expect(JSON.parse(body.contents[0].parts[0].text).files[0].path).toBe(path);
});
it('keeps separate caches per provider and model', async () => {
  const { service, send } = setup();
  const run = () => service.explain('repo', 'a', project);
  vi.stubEnv('AI_PROVIDER', 'gemini');
  vi.stubEnv('GEMINI_MODEL', 'first');
  vi.stubEnv('GEMINI_API_KEY', 'test');
  send.mockResolvedValueOnce(geminiReply());
  await run();
  vi.stubEnv('AI_PROVIDER', 'groq');
  vi.stubEnv('GROQ_API_KEY', 'groq-test');
  vi.stubEnv('GROQ_MODEL', 'first');
  await run();
  expect(send.mock.calls[1][0]).toBe(
    'https://api.groq.com/openai/v1/chat/completions',
  );
  expect(send.mock.calls[1][1].headers).toMatchObject({
    Authorization: 'Bearer groq-test',
  });
  vi.stubEnv('GROQ_MODEL', 'second');
  await run();
  vi.stubEnv('AI_PROVIDER', 'gemini');
  expect(await run()).toMatchObject({ cached: true });
  expect(send).toHaveBeenCalledTimes(3);
});
it('never falls back or caches after Gemini quota exhaustion', async () => {
  const { service, send, cache } = setup();
  vi.stubEnv('AI_PROVIDER', 'gemini');
  vi.stubEnv('GEMINI_API_KEY', 'test');
  send.mockResolvedValueOnce(new Response('private', { status: 429 }));
  await expect(service.explain('repo', 'a', project)).rejects.toThrow(/quota/);
  expect(send).toHaveBeenCalledTimes(1);
  expect(cache.size).toBe(0);
});
it.each(['unknown', 'openai', 'ollama', 'gemini', 'groq'])(
  'rejects invalid configuration before reading source for %s',
  async (name) => {
    const { service, send, repos } = setup();
    vi.stubEnv('AI_PROVIDER', name);
    vi.stubEnv('GEMINI_API_KEY', '');
    vi.stubEnv('GROQ_API_KEY', '');
    await expect(service.explain('repo', 'a', project)).rejects.toThrow();
    expect(repos.getFile).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  },
);
it('rejects stale UI provider without transmitting code', async () => {
  const { service, send } = setup();
  await expect(
    service.explain('repo', 'a', { ...project, expectedEngine: 'gemini:old' }),
  ).rejects.toThrow(/changed/);
  expect(send).not.toHaveBeenCalled();
});
it('rejects incomplete Gemini output even when JSON looks valid', async () => {
  const { service, send, cache } = setup();
  vi.stubEnv('AI_PROVIDER', 'gemini');
  vi.stubEnv('GEMINI_API_KEY', 'test');
  send.mockResolvedValueOnce(
    Response.json({
      candidates: [
        {
          finishReason: 'MAX_TOKENS',
          content: { parts: [{ text: JSON.stringify(answer) }] },
        },
      ],
    }),
  );
  await expect(service.explain('repo', 'a', project)).rejects.toThrow(
    /incomplete/,
  );
  expect(cache.size).toBe(0);
});

function auto() {
  const state = setup();
  vi.stubEnv('AI_PROVIDER', 'gemini');
  vi.stubEnv('AI_AUTO_FALLBACK', 'true');
  vi.stubEnv('GEMINI_API_KEY', 'test');
  return {
    ...state,
    run: (id: string) => state.service.explain('repo', id, project),
  };
}
function limited(seconds: string) {
  return new Response(null, {
    status: 429,
    headers: { 'Retry-After': seconds },
  });
}
it('uses Groq during cooldown, caches under Groq, and retries Gemini after expiry', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  const { run, send, service, cache } = auto();
  send.mockResolvedValueOnce(limited('30'));
  const [first, second] = await Promise.all([run('a'), run('a')]);
  expect(first).toMatchObject({ result: { provider: 'groq' } });
  expect(second).toEqual(first);
  expect([...cache.values()][0].generatorKey).toMatch(/^groq:/);
  expect(service.providerStatus().next).toBe('groq');
  expect(send).toHaveBeenCalledTimes(2);
  vi.advanceTimersByTime(29000);
  await run('b');
  expect(send.mock.calls[2][0]).toContain('api.groq.com');
  vi.advanceTimersByTime(1000);
  expect(await run('a')).toMatchObject({ cached: true });
  expect(send).toHaveBeenCalledTimes(3);
  send.mockResolvedValueOnce(geminiReply());
  expect(await run('c')).toMatchObject({ result: { provider: 'gemini' } });
  expect(service.providerStatus().cooldowns[0].retryAt).toBeNull();
  expect(send.mock.calls[3][0]).toContain('googleapis.com');
});
it('respects retryDelay when header is absent and does not loop if both fail', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  const { send, service, run, cache } = auto();
  send
    .mockResolvedValueOnce(
      Response.json(
        { error: { details: [{ retryDelay: '2.5s' }] } },
        { status: 429 },
      ),
    )
    .mockResolvedValueOnce(limited('60'));
  await expect(run('a')).rejects.toThrow(/Retry after/);
  expect(service.providerStatus().next).toBeNull();
  await expect(run('b')).rejects.toThrow(/cooling/);
  expect(send).toHaveBeenCalledTimes(2);
  expect(cache.size).toBe(0);
  vi.advanceTimersByTime(2500);
  send.mockResolvedValueOnce(geminiReply());
  expect(await run('c')).toMatchObject({ result: { provider: 'gemini' } });
});
it.each([503, 504, 408])('retries temporary HTTP %s once', async (status) => {
  const { run, send } = auto();
  send.mockResolvedValueOnce(new Response(null, { status }));
  expect(await run('a')).toMatchObject({ result: { provider: 'groq' } });
  expect(send).toHaveBeenCalledTimes(2);
});
it('retries a provider timeout', async () => {
  const { run, send } = auto();
  send.mockRejectedValueOnce(new DOMException('timeout', 'TimeoutError'));
  expect(await run('a')).toMatchObject({ result: { provider: 'groq' } });
});
it.each([400, 401, 403])('does not reroute HTTP %s', async (status) => {
  const { run, send } = auto();
  send.mockResolvedValueOnce(new Response(null, { status }));
  await expect(run('a')).rejects.toThrow('HTTP ' + status);
  expect(send).toHaveBeenCalledTimes(1);
});
it('does not reroute invalid model output', async () => {
  const { run, send } = auto();
  send.mockResolvedValueOnce(Response.json({ candidates: [] }));
  await expect(run('a')).rejects.toThrow();
  expect(send).toHaveBeenCalledTimes(1);
});
it('constrains Groq citations to real excerpt lines and resolves them', async () => {
  const { service, send } = setup();
  const result = await service.explain('repo', 'a', project);
  const request = JSON.parse(String(send.mock.calls[0][1].body));
  const input = JSON.parse(request.messages[1].content);
  const allowed =
    request.response_format.json_schema.schema.properties.references.items
      .properties.citation.enum;
  const selected = input.citationOptions.find((option: any) =>
    allowed.includes(option.id),
  );

  expect(selected).toBeDefined();
  expect(result).toMatchObject({
    result: {
      references: [
        { path: selected.path, line: selected.line, reason: 'call' },
      ],
    },
  });
  expect(
    input.files.some(
      (file: any) =>
        file.path === selected.path &&
        file.lines[selected.line - file.start].trim(),
    ),
  ).toBe(true);
});
it('rejects a Groq citation option that was not supplied', async () => {
  const { service, send, cache } = setup();
  send.mockResolvedValueOnce(
    Response.json({
      choices: [
        {
          finish_reason: 'stop',
          message: {
            content: JSON.stringify({
              ...answer,
              references: [{ citation: 'unprovided', reason: 'call' }],
            }),
          },
        },
      ],
    }),
  );
  await expect(service.explain('repo', 'a', project)).rejects.toThrow();
  expect(cache.size).toBe(0);
});
it('allows only one concurrent recovery probe', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  const { send, run } = auto();
  send.mockResolvedValueOnce(limited('2'));
  await run('a');
  vi.advanceTimersByTime(2000);
  let release!: (response: Response) => void;
  send.mockImplementationOnce(
    () =>
      new Promise<Response>((resolve) => {
        release = resolve;
      }),
  );
  const one = run('b');
  await vi.waitFor(() => expect(release).toBeDefined());
  expect(await run('c')).toMatchObject({ result: { provider: 'groq' } });
  release(geminiReply());
  expect(await one).toMatchObject({ result: { provider: 'gemini' } });
});
it('rejects a stale client that did not see the fallback destination', async () => {
  const { service, send } = auto();
  const { provider, model } = service.providerStatus();
  await expect(
    service.explain('repo', 'a', {
      ...project,
      expectedEngine: provider + ':' + model,
    }),
  ).rejects.toThrow(/changed/);
  expect(send).not.toHaveBeenCalled();
});

it('keeps serving Groq if the first Gemini retry is still limited', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  const { send, run, service } = auto();
  send.mockResolvedValueOnce(limited('1'));
  await run('a');
  vi.advanceTimersByTime(1000);
  send.mockResolvedValueOnce(limited('120'));
  expect(await run('b')).toMatchObject({ result: { provider: 'groq' } });
  expect(service.providerStatus().next).toBe('groq');
  expect(send).toHaveBeenCalledTimes(4);
});
it('respects the configured route signature even during cooldown', async () => {
  const { send, service } = auto();
  const { expectedEngine } = service.providerStatus();
  send.mockResolvedValueOnce(limited('30'));
  await service.explain('repo', 'a', { ...project, expectedEngine });
  expect(
    await service.explain('repo', 'b', { ...project, expectedEngine }),
  ).toMatchObject({ result: { provider: 'groq' } });
});
