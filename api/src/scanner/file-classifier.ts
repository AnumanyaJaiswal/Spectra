import { posix } from 'node:path';

import { manifestKinds } from './manifest-detector.js';

const languages: Record<string, string> = {
  ts: 'TypeScript',
  tsx: 'TypeScript',
  mts: 'TypeScript',
  cts: 'TypeScript',
  js: 'JavaScript',
  jsx: 'JavaScript',
  mjs: 'JavaScript',
  cjs: 'JavaScript',
  rb: 'Ruby', php: 'PHP', rs: 'Rust', kt: 'Kotlin', vue: 'Vue', svelte: 'Svelte',
  py: 'Python',
  java: 'Java',
  c: 'C',
  cpp: 'C++',
  hpp: 'C++',
  go: 'Go',
};

// This function classifies a file based on its path, determining its programming language, whether it's a test file, a configuration file, or a generated file.
export function classify(path: string) {
  const name = posix.basename(path);
  const language =
    languages[posix.extname(name).slice(1).toLowerCase()] ?? null;
  const test =
    /(^|\/)(__tests__|tests?|spec)\//i.test(path) ||
    /(?:\.(spec|test)\.[^.]+$|^test_.+\.py$|_test\.(py|go)$|Test\.java$)/.test(
      name,
    );
  const config = manifestKinds.has(name) ||
    /^(?:package\.json|tsconfig.*\.json|nest-cli\.json|schema\.prisma|(?:dockerfile|containerfile)(?:\..*)?|(?:docker-)?compose.*\.ya?ml|(?:vite|vitest|prisma|next)\.config\..+)$/i.test(
      name,
    );
  const generated =
    /^(?:package-lock\.json|npm-shrinkwrap\.json|pnpm-lock\.yaml|yarn\.lock)$/.test(
      name,
    ) || /\.d\.[cm]?ts$|\.generated\.[^/]+$/.test(name);
  return { language, test, config, generated };
}

// This function finds the nearest ancestor directory of a given path that is included in a set of root directories. It traverses up the directory tree until it finds a match or reaches the root.
export function owningRoot(path: string, roots: Set<string>) {
  let dir = posix.dirname(path);
  while (dir !== '.' && !roots.has(dir)) dir = posix.dirname(dir);
  return dir;
}

// This function determines the primary programming language used in a set of file paths. It counts the occurrences of each language and returns the one with the highest count, or null if no languages are found.
export function primaryLanguage(paths: string[]) {
  const counts = new Map<string, number>();
  for (const path of paths) {
    const f = classify(path);
    if (f.language && !f.test && !f.config && !f.generated) {
      counts.set(f.language, (counts.get(f.language) ?? 0) + 1);
    }
  }
  return (
    [...counts].sort(
      (a, b) => b[1] - a[1] || a[0].localeCompare(b[0]),
    )[0]?.[0] ?? null
  );
}