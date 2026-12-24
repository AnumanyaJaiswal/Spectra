import { afterEach, it, expect, vi } from 'vitest';
import {
  BadGatewayException,
  ConflictException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { CacheService } from './cache.service.js';
import { dispatch, transient, redisUrl } from './queue.js';
import { processAnalysis } from './analysis.processor.js';
import { UnrecoverableError } from 'bullmq';
import { SnapshotAnalysisService } from '../analysis/persistence/snapshot-analysis.service.js';
import { AnalysisQueue } from '../analysis/http/analysis-queue.js';

const data = { repositoryId: 'repo', analysisId: 'snapshot' };
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});
it('does not schedule a cache hit', async () => {
  const connection = vi.fn();
  const queue = new AnalysisQueue(
    {} as never,
    { run: async () => ({ status: 'COMPLETED', cached: true }) } as never,
    { enabled: true, connection } as never,
  );
  expect(await queue.request('repo', 'snapshot')).toEqual({
    status: 'COMPLETED',
    cached: true,
  });
  expect(connection).not.toHaveBeenCalled();
});
it('uses only snapshot references and a stable job ID', async () => {
  const add = vi.fn();
  await dispatch({ add } as never, data);
  expect(add).toHaveBeenCalledWith('analyze', data, { jobId: data.analysisId });
});
it('ignores stale jobs already claimed elsewhere', async () => {
  const run = vi.fn().mockRejectedValue(new ConflictException());
  await processAnalysis({ run } as never, data, 1);
  expect(run).toHaveBeenCalledWith('repo', 'snapshot', {}, false, 'worker', {
    attempt: 1,
    maxAttempts: 3,
  });
});
it('sanitizes terminal errors without retry', async () => {
  const run = vi
    .fn()
    .mockRejectedValue(new UnprocessableEntityException('secret source'));
  const err = await processAnalysis({ run } as never, data, 1).catch((e) => e);
  expect(err).toBeInstanceOf(UnrecoverableError);
  expect(err.message).not.toContain('secret source');
});
it('limits retries to temporary failures', () => {
  expect(transient(new BadGatewayException())).toBe(true);
  expect(transient({ code: 'P2024' })).toBe(true);
  expect(transient({ code: 'P2003' })).toBe(false);
  expect(transient(new Error('parser'))).toBe(false);
});
it.each([
  [1, 'PENDING'],
  [3, 'FAILED'],
] as const)('persists attempt %i outcome', async (attempt, status) => {
  const updateMany = vi.fn().mockResolvedValue({ count: 1 });
  const db = {
    $transaction: async () => ({ hit: false, cacheKey: 'k', rows: [] }),
    repositoryAnalysis: { updateMany },
  };
  const engine = new SnapshotAnalysisService(
    db as never,
    {} as never,
    {} as never,
  );
  updateMany.mockRejectedValueOnce(new BadGatewayException());
  vi.spyOn((await import('@nestjs/common')).Logger, 'error').mockImplementation(
    () => {},
  );
  await expect(
    engine.run('r', 'a', {}, false, 'worker', { attempt, maxAttempts: 3 }),
  ).rejects.toThrow();
  const last = updateMany.mock.calls.at(-1)?.[0];
  expect(last.data.staticAnalysisStatus).toBe(status);
  expect(last.where.staticAnalysisSummary.path).toEqual(['runId']);
  if (attempt === 1)
    expect(last.data.staticAnalysisSummary.progress.attempt).toBe(2);
});
it('isolates cache keys and expires entries after five minutes', async () => {
  vi.stubEnv('REDIS_URL', 'redis://localhost');
  const cache = new CacheService();
  const values = new Map();
  const set = vi.fn((k, v, _options: unknown) => values.set(k, v));
  vi.spyOn(cache, 'connection').mockReturnValue({
    client: Promise.resolve({ get: (k: string) => values.get(k), set }),
  } as never);
  const load = vi.fn(async () => ({ nodes: [] }));
  await cache.graph(['repo', 'a', 'view'], load);
  await cache.graph(['repo', 'a', 'view'], load);
  await cache.graph(['repo', 'b', 'view'], load);
  expect(load).toHaveBeenCalledTimes(2);
  expect(set.mock.calls[0][2]).toEqual({ EX: 300 });
});
it('still reads graph on Redis failure', async () => {
  vi.stubEnv('REDIS_URL', 'redis://localhost');
  const cache = new CacheService();
  vi.spyOn(cache, 'connection').mockReturnValue({
    client: Promise.reject(Error('offline')),
  } as never);
  expect(await cache.graph(['a'], async () => 42)).toBe(42);
});
it('preserves local mode without Redis', async () => {
  vi.stubEnv('REDIS_URL', '');
  expect(redisUrl()).toBeUndefined();
  const cache = new CacheService();
  const connect = vi.spyOn(cache, 'connection');
  expect(await cache.graph([], async () => 1)).toBe(1);
  expect(connect).not.toHaveBeenCalled();
});
