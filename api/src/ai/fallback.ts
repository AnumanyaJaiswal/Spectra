import { ServiceUnavailableException } from '@nestjs/common';
import type { Engine } from './adapters.js';

export class TemporaryFailure extends ServiceUnavailableException {
  constructor(
    readonly delayMs: number,
    message: string,
  ) {
    super(message);
  }
}

export async function retryDelay(response: Response): Promise<number> {
  const header = response.headers.get('retry-after')?.trim();
  const delays: number[] = [];
  if (header) {
    const ms = /^\d+(\.\d+)?$/.test(header)
      ? Number(header) * 1000
      : Date.parse(header) - Date.now();
    if (Number.isFinite(ms) && ms > 0) delays.push(ms);
  }
  try {
    const body = await response.json();
    const details = body?.error?.details;
    if (Array.isArray(details))
      for (const detail of details) {
        const value = detail?.retryDelay;
        if (typeof value === 'string' && /^\d+(\.\d+)?s$/.test(value)) {
          const ms = Number(value.slice(0, -1)) * 1000;
          if (Number.isFinite(ms) && ms > 0) delays.push(ms);
        }
      }
  } catch {
    /* Some upstream errors have no JSON body. */
  }
  return delays.length
    ? Math.min(86400000, Math.max(1000, ...delays))
    : response.status === 429
      ? 60000
      : 15000;
}

type Window = { until: number; probing: boolean };
const id = (e: Engine) => e.provider + ':' + e.model;

// State belongs to one NestJS service instance. A request after expiry acts as the probe.
export class Cooldowns {
  private windows = new Map<string, Window>();
  blocked(e: Engine) {
    const state = this.windows.get(id(e));
    return !!state && (state.probing || state.until > Date.now());
  }
  retryAt(e: Engine) {
    const state = this.windows.get(id(e));
    return state && state.until > Date.now()
      ? new Date(state.until).toISOString()
      : null;
  }
  async attempt<T>(e: Engine, work: () => Promise<T>): Promise<T> {
    const key = id(e);
    const previous = this.windows.get(key);
    if (this.blocked(e))
      throw new TemporaryFailure(0, 'AI provider is cooling down.');
    if (previous) previous.probing = true;
    try {
      const value = await work();
      // A late success must not erase a newer quota failure.
      if (previous && this.windows.get(key) === previous)
        this.windows.delete(key);
      return value;
    } catch (error) {
      if (error instanceof TemporaryFailure && error.delayMs > 0) {
        this.windows.set(key, {
          until: Math.max(
            this.windows.get(key)?.until ?? 0,
            Date.now() + error.delayMs,
          ),
          probing: false,
        });
      }
      throw error;
    } finally {
      if (previous) previous.probing = false;
    }
  }
}
