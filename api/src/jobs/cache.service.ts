// graph data ko Redis mein temporarily cache karta hai, taaki same graph dobara maangne par database se phir build na karna pade.

import { Injectable, type OnModuleDestroy } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { bounded, producer, redisUrl } from './queue.js';

@Injectable()
export class CacheService implements OnModuleDestroy {
  private queue?: ReturnType<typeof producer>;
  get enabled() {
    return !!redisUrl();
  }
  connection() {
    const url = redisUrl();
    if (!url) throw Error('Missing REDIS_URL');
    return (this.queue ??= producer(url));
  }
  async onModuleDestroy() {
    await this.queue?.close();
  }
  async graph<T>(identity: unknown, build: () => Promise<T>): Promise<T> {
    if (!this.enabled) return build();
    const key =
      'spectra:graph:v1:' +
      createHash('sha256').update(JSON.stringify(identity)).digest('hex');
    const client = this.connection().client;
    try {
      const hit = await bounded(
        client.then((c) => c.get(key)),
        300,
      );
      if (hit) return JSON.parse(hit) as T;
    } catch {
      /* Redis cache failure must never block a database read. */
    }
    const result = await build();
    try {
      const json = JSON.stringify(result);
      if (Buffer.byteLength(json) <= 512 * 1024)
        await bounded(
          client.then((c) => c.set(key, json, { EX: 300 })),
          300,
        );
    } catch {
      /* Best effort. */
    }
    return result;
  }
}
