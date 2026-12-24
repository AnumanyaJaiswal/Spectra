// Redis/BullMQ connection and queue setup.

import { HttpException, Logger } from '@nestjs/common';
import { Queue } from 'bullmq';
export type Task = { repositoryId: string; analysisId: string };
export const queueName = 'spectra-analysis-v1';
export const maxAttempts = 3;

export function redisUrl() {
  const url = process.env.REDIS_URL?.trim();
  if (!url) return undefined;
  if (!/^rediss?:\/\//.test(url))
    throw Error('REDIS_URL must use redis or rediss.');
  return url;
}

// batata hai ki error temporary hai ya nahi—taaki retry kiya ja sake.
export function transient(error: unknown) {
  if (error instanceof HttpException)
    return [408, 429, 502, 503, 504].includes(error.getStatus());
  return [
    'P1001',
    'P1002',
    'P1008',
    'P2024',
    'P2028',
    'P2034',
    'ETIMEDOUT',
    'ECONNRESET',
    'ECONNREFUSED',
    'EAI_AGAIN',
  ].includes(String((error as { code?: unknown })?.code));
}

// BullMQ queue banata hai: failed jobs ko zyada se zyada 3 attempts, exponential backoff, aur complete/failed jobs cleanup.
export function producer(url: string) {
  const queue = new Queue<Task>(queueName, {
    connection: { url, maxRetriesPerRequest: 1, connectTimeout: 3000 },
    defaultJobOptions: {
      attempts: maxAttempts,
      backoff: { type: 'exponential', delay: 5000 },
      removeOnComplete: true,
      removeOnFail: true,
    },
  });
  queue.on('error', () =>
    Logger.warn(
      'Redis unavailable. Pending snapshots remain in PostgreSQL.',
      queueName,
    ),
  );
  return queue;
}

// repository analysis ka job add karta hai. analysisId job ID hai, isliye usi analysis ka duplicate job nahi banta.
export function dispatch(queue: Queue<Task>, data: Task) {
  return queue.add('analyze', data, { jobId: data.analysisId });
}

// Redis operation ke liye time limit lagata hai.
export async function bounded<T>(work: Promise<T>, ms: number) {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      work,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(Error('Redis timeout')), ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}
