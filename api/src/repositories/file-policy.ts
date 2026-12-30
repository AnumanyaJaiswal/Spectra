// Decide karega konsi files open hongi
import { posix } from 'node:path';
import type { TreeEntry } from '../github/github.service.js';

const MAX_FILE_BYTES = 256 * 1024;

const supportedExtensions = new Set([
  '.js',
  '.jsx',
  '.mjs',
  '.cjs',
  '.ts',
  '.tsx',
  '.mts',
  '.cts',
  '.json',
  '.md',
  '.txt',
  '.yaml',
  '.yml',
  '.html',
  '.css',
  '.rb',
  '.ru',
  '.rs',
  '.kt',
  '.kts',
  '.php',
  '.vue',
  '.svelte',
  '.prisma',
  '.py',
  '.java',
  '.c',
  '.cpp',
  '.cc',
  '.cxx',
  '.hh',
  '.hxx',
  '.h',
  '.hpp',
  '.go',
  '.sh',
]);

const ignoredDirectories = new Set([
  'node_modules',
  'vendor',
  'dist',
  'build',
  'coverage',
  '.next',
  'generated',
  'target',
  '.gradle',
  '__pycache__',
  '.venv',
  '.git',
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
  if (entry.size === undefined || entry.size > MAX_FILE_BYTES)
    return 'size-limit';
  if (name.endsWith('.min.js') || name.endsWith('.min.css')) return 'minified';

  if (
    [
      '.npmrc',
      '.pypirc',
      '.netrc',
      'credentials.json',
      'secrets.json',
      'id_rsa',
      'id_ed25519',
    ].includes(name) ||
    /(?:^|[._-])(?:secrets?|credentials?)(?:[._-]|$)/.test(name) ||
    /service[-_]?account.*\.json$|\.(?:pem|key|p12|pfx)$/.test(name)
  )
    return 'sensitive-file';
  if (/^(?:dockerfile|containerfile)(?:\.|$)/.test(name)) return null;
  if (
    [
      'gemfile',
      'go.mod',
      'pom.xml',
      'build.gradle',
      'build.gradle.kts',
      'cargo.toml',
      'pyproject.toml',
    ].includes(name)
  )
    return null;
  if (overviewRole(entry.path)) return null;
  if (supportedExtensions.has(posix.extname(name))) return null;

  return 'unsupported-type';
}
// Keep only readable blobs and the parent folders needed by the explorer.
export function compactTree(tree: TreeEntry[]) {
  const keep = new Set<string>();
  for (const entry of tree) {
    if (
      getSkipReason(entry) !== null ||
      /(^|\/)(package-lock\.json|npm-shrinkwrap\.json|.*\.generated\.[^/]+)$/i.test(
        entry.path,
      )
    )
      continue;
    keep.add(entry.path);
    for (
      let i = entry.path.indexOf('/');
      i >= 0;
      i = entry.path.indexOf('/', i + 1)
    ) {
      keep.add(entry.path.slice(0, i));
    }
  }
  return tree.filter((entry) => keep.has(entry.path));
}