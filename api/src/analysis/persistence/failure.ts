// Meaningful error messages generate karna

import { HttpException } from '@nestjs/common';
export type Stage = 'manifest' | 'source' | 'parser' | 'database' | 'worker';
export function analysisFailure(error: unknown, stage: Stage) {
  const e = error as {
    code?: unknown;
    message?: unknown;
    name?: unknown;
    stack?: unknown;
  };
  const code =
    typeof e?.code === 'string' && /^[A-Z0-9_]{2,40}$/.test(e.code)
      ? e.code
      : 'UNKNOWN';
  const status = error instanceof HttpException ? error.getStatus() : 0;
  const msg = String(e?.message ?? '');
  if (status === 429) return 'GitHub rate limit reached. Wait before retrying.';
  if (
    status === 502 ||
    (status === 404 && ['manifest', 'source'].includes(stage))
  )
    return 'Repository source unavailable. Check GitHub access and retry.';
  if (
    ['P2028', 'P2024', 'P1008', 'ETIMEDOUT'].includes(code) ||
    /transaction.*timed out|unable to start a transaction/i.test(msg)
  )
    return 'Database or connection timeout. Check connectivity and retry.';
  if (
    ['MODULE_NOT_FOUND', 'ERR_MODULE_NOT_FOUND', 'ENOENT'].includes(code) &&
    stage === 'parser'
  )
    return 'Parser dependency missing. Install API dependencies and rebuild.';
  if (
    stage === 'parser' &&
    (/wasm|webassembly|grammar/i.test(msg) ||
      error instanceof WebAssembly.CompileError)
  )
    return 'Parser grammar failed to load. Check the WASM installation.';
  if (/^P\d{4}$/.test(code) || stage === 'database')
    return 'Database operation failed. Check the worker logs.';
  return 'Static analysis failed during ' + stage + '. Check the worker logs.';
}
// Do not log arbitrary error messages, source text, URLs or Prisma query arguments.
export function workerDiagnostic(error: unknown) {
  const e = error as { code?: unknown; stack?: unknown };
  const code =
    typeof e?.code === 'string' && /^[A-Z0-9_]{2,40}$/.test(e.code)
      ? e.code
      : 'UNKNOWN';
  const where =
    typeof e?.stack === 'string'
      ? e.stack.match(/\n\s+at [^\n]*?[\\/]([\w.-]+\.[cm]?[jt]s:\d+:\d+)/)?.[1]
      : undefined;
  return [
    code,
    error instanceof HttpException ? 'HTTP ' + error.getStatus() : '',
    where,
  ]
    .filter(Boolean)
    .join(' ');
}
