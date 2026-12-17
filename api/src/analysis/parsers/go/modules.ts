import { posix } from 'node:path';
import { readManifest } from '../../../scanner/manifest-detector.js';
type Row = {
  path: string;
  sha: string;
  id: string;
  size: number | null;
  skipReason: string | null;
};
export type GoModules = Map<string, { name: string; requires: Set<string> }>;
export async function loadGoModules(
  rows: Row[],
  read: (batch: Row[]) => Promise<Map<string, string>>,
) {
  const modules: GoModules = new Map(),
    warnings: string[] = [];
  const manifests = rows.filter((r) => posix.basename(r.path) === 'go.mod');
  let bytes = 0;
  for (let i = 0; i < manifests.length; i += 10) {
    const batch = manifests.slice(i, i + 10).filter((r, j) => {
      modules.set(posix.dirname(r.path), { name: '', requires: new Set() });
      if (
        i + j >= 100 ||
        r.skipReason ||
        (r.size ?? 0) > 262144 ||
        bytes >= 4194304
      ) {
        warnings.push(r.path);
        return false;
      }
      return true;
    });
    if (!batch.length) continue;
    const contents = await read(batch);
    for (const r of batch) {
      const text = contents.get(r.id);
      const name = text?.match(/^\s*module\s+["`]?([^"\s`]+)/m)?.[1];
      if (
        !text ||
        !name ||
        name.startsWith('//') ||
        Buffer.byteLength(text) > 262144 ||
        (bytes += Buffer.byteLength(text)) > 4194304
      ) {
        warnings.push(r.path);
        continue;
      }
      const deps = readManifest('go.mod', text).dependencies;
      if (deps.length > 2000) warnings.push(r.path);
      modules.set(posix.dirname(r.path), {
        name,
        requires: new Set(deps.slice(0, 2000).map((d) => d.name)),
      });
    }
  }
  return { modules, warnings };
}
export function nearest(path: string, modules: GoModules) {
  let d = posix.dirname(path);
  while (!modules.has(d) && d !== '.' && d !== '/') d = posix.dirname(d);
  return { dir: d, mod: modules.get(d) };
}
