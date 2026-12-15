// External packages aur assets identify karegi

import { posix } from 'node:path';
import { isBuiltin } from 'node:module';

export type PackageScopes = ReadonlyMap<string, ReadonlySet<string>>;
type Entry = {
  id: string;
  path: string;
  skipReason: string | null;
  size: number | null;
};
function record(x: unknown): x is Record<string, unknown> {
  return !!x && typeof x === 'object' && !Array.isArray(x);
}
const sections = [
  'dependencies',
  'devDependencies',
  'peerDependencies',
  'optionalDependencies',
];

// Only read manifests, never evaluate scripts or install the imported project's dependencies.
export async function discoverPackages(
  rows: readonly Entry[],
  read: (id: string) => Promise<string>,
) {
  const scopes = new Map<string, Set<string>>();
  const workspaceNames = new Set<string>();
  const warnings: string[] = [];
  let bytes = 0;
  const manifests = rows.filter(
    (row) => posix.basename(row.path) === 'package.json',
  );
  for (const [i, row] of manifests.entries()) {
    const names = new Set<string>();
    scopes.set(posix.dirname(row.path), names);
    if (
      i >= 100 ||
      row.skipReason ||
      (row.size ?? 0) > 262144 ||
      bytes >= 4194304
    ) {
      warnings.push(row.path);
      continue;
    }
    const text = await read(row.id);
    const length = Buffer.byteLength(text);
    bytes += length;
    if (length > 262144 || bytes > 4194304) {
      warnings.push(row.path);
      continue;
    }
    try {
      const data: unknown = JSON.parse(text.replace(/^\uFEFF/, ''));
      if (!record(data)) throw new Error('Invalid manifest');
      if (typeof data.name === 'string') workspaceNames.add(data.name);
      for (const key of sections) {
        const group = data[key];
        if (group === undefined) continue;
        if (!record(group)) {
          warnings.push(row.path);
          continue;
        }
        for (const [name, spec] of Object.entries(group)) {
          if (
            typeof spec === 'string' &&
            !/^(workspace|link|file|portal):/.test(spec)
          )
            names.add(name);
        }
      }
    } catch {
      warnings.push(row.path);
    }
  }
  for (const names of scopes.values())
    for (const name of workspaceNames) names.delete(name);
  return { scopes, warnings: [...new Set(warnings)] };
}

export function declaredExternal(
  spec: string,
  path: string,
  scopes?: PackageScopes,
) {
  if (isBuiltin(spec)) return true;
  if (!scopes || /^[./#]/.test(spec)) return false;
  const name = spec
    .split('/')
    .slice(0, spec.startsWith('@') ? 2 : 1)
    .join('/');
  let dir = posix.dirname(path);
  while (true) {
    const names = scopes.get(dir);
    if (names) return names.has(name);
    const parent = posix.dirname(dir);
    if (parent === dir) return false;
    dir = parent;
  }
}

export function assetKind(spec: string) {
  const path = spec.split(/[?#]/, 1)[0];
  if (/\.(css|scss|sass|less|styl)$/i.test(path)) return 'STYLE';
  if (/\.(png|jpe?g|svg|gif|webp|ico|avif|bmp)$/i.test(path)) return 'IMAGE';
  if (/\.(woff2?|ttf|otf|eot)$/i.test(path)) return 'FONT';
  if (/\.(mp4|webm|mp3|wav|ogg)$/i.test(path)) return 'MEDIA';
  return undefined;
}