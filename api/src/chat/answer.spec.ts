import { afterEach, beforeEach, vi } from 'vitest';
import { Cooldowns } from '../ai/fallback.js';
import { AnswerService } from './answer.service.js';

const item = {
  id: 'real-id',
  fileId: 'f',
  path: 'src/a.ts',
  startLine: 10,
  endLine: 11,
  snippet: 'function a() {\n}',
  reasons: [],
  score: 50,
};
const good = {
  insufficient: false,
  sections: [{ text: 'A runs.', evidence: ['E1'] }],
};
const gemini = (value: unknown) =>
  Response.json({
    candidates: [
      {
        finishReason: 'STOP',
        content: { parts: [{ text: JSON.stringify(value) }] },
      },
    ],
  });
const groq = (value: unknown) =>
  Response.json({
    choices: [
      { finish_reason: 'stop', message: { content: JSON.stringify(value) } },
    ],
  });
const limited = () =>
  new Response('{}', { status: 429, headers: { 'retry-after': '30' } });

function setup(status = 'ok', items = [item]) {
  const retrieve = vi.fn().mockResolvedValue({
    status,
    commitSha: 'c1',
    partialAnalysis: false,
    items,
  });
  const service = new AnswerService({ retrieve } as never, new Cooldowns());
  return () => service.answer('r', 'a', 'what is a?');
}

describe('grounded answer', () => {
  const fetch = vi.fn();
  beforeEach(() => {
    vi.stubGlobal('fetch', fetch.mockReset());
    vi.stubEnv('AI_PROVIDER', 'gemini');
    vi.stubEnv('AI_AUTO_FALLBACK', 'true');
    vi.stubEnv('AI_FALLBACK_PROVIDER', 'groq');
    vi.stubEnv('GEMINI_API_KEY', 'test');
    vi.stubEnv('GROQ_API_KEY', 'test');
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it('maps evidence ids to server-owned paths and lines', async () => {
    fetch.mockResolvedValue(gemini(good));
    expect(await setup()()).toMatchObject({
      status: 'answered',
      provider: 'gemini',
      sections: [
        { citations: [{ id: 'real-id', path: 'src/a.ts', startLine: 10 }] },
      ],
    });
  });

  it.each([
    [{ insufficient: false, sections: [{ text: 'x', evidence: ['E9'] }] }],
    [{ insufficient: false, sections: [{ text: 'x', evidence: [] }] }],
    [{ nonsense: true }],
  ])('rejects bad model output %j', async (value) => {
    fetch.mockResolvedValue(gemini(value));
    await expect(setup()()).rejects.toThrow('Invalid answer');
  });

  it('spends no quota without usable evidence', async () => {
    expect((await setup('no_match', [])()).status).toBe('no_match');
    expect((await setup('ok', [{ ...item, score: 3 }])()).status).toBe(
      'insufficient_evidence',
    );
    const secret = { ...item, snippet: 'const password = "hunter2hunter2"' };
    expect((await setup('ok', [secret])()).status).toBe(
      'insufficient_evidence',
    );
    expect(fetch).not.toHaveBeenCalled();
  });

  it('falls back to groq, then returns to gemini after cooldown', async () => {
    vi.useFakeTimers();
    const ask = setup();
    fetch.mockResolvedValueOnce(limited()).mockResolvedValueOnce(groq(good));
    expect(await ask()).toMatchObject({ provider: 'groq' });
    fetch.mockResolvedValueOnce(groq(good));
    expect(await ask()).toMatchObject({ provider: 'groq' });
    vi.advanceTimersByTime(31000);
    fetch.mockResolvedValueOnce(gemini(good));
    expect(await ask()).toMatchObject({ provider: 'gemini' });
    expect(fetch).toHaveBeenCalledTimes(4);
  });

  it('falls back on timeout', async () => {
    fetch
      .mockRejectedValueOnce(new DOMException('slow', 'TimeoutError'))
      .mockResolvedValueOnce(groq(good));
    expect(await setup()()).toMatchObject({ provider: 'groq' });
  });

  it('reports when both providers are unavailable', async () => {
    fetch.mockImplementation(async () => limited());
    await expect(setup()()).rejects.toThrow('No provider available');
  });
});