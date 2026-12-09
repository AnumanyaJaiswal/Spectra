// Decide karega konsi files open hongi
import { posix } from 'node:path';
import type { TreeEntry } from '../github/github.service.js';

const MAX_FILE_BYTES = 256 * 1024;

const supportedExtensions = new Set([
  '.js', '.jsx', '.mjs', '.cjs', '.ts', '.tsx', '.mts', '.cts',
  '.json', '.md', '.txt', '.yaml', '.yml', '.html', '.css',
  '.py', '.java', '.c', '.cpp', '.h', '.hpp', '.go',
]);

const ignoredDirectories = new Set([
  'node_modules', 'vendor', 'dist', 'build', 'coverage', '.next',
]);

export function overviewRole(path: string) {
  if (path === 'package.json') return 'package';
  if (/^(?:\.github\/|docs\/)?readme(?:\.[^/]+)?$/i.test(path)) return 'readme';
  if (/^(license|licence|copying)(\.[^/]+)?$/i.test(path)) return 'license';
  return null;
}

export function getSkipReason(entry: TreeEntry): string | null {
  if (entry.type !== 'blob') return entry.type;
  if (entry.mode === '120000') return 'symlink';

  const parts = entry.path.toLowerCase().split('/');
  const name = parts[parts.length - 1];

  if (parts.some((part) => ignoredDirectories.has(part))) return 'generated';
  if (name === '.env' || name.startsWith('.env.')) return 'environment-file';
  if (entry.size === undefined || entry.size > MAX_FILE_BYTES) return 'size-limit';
  if (name.endsWith('.min.js') || name.endsWith('.min.css')) return 'minified';

  if (overviewRole(entry.path)) return null;
  if (supportedExtensions.has(posix.extname(name))) return null;

  return 'unsupported-type';
}