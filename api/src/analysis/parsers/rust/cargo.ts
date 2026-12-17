import { posix } from 'node:path';
import { parse } from 'smol-toml';
import { isObject } from '../../../scanner/manifest-detector.js';
export type Crates = Map<
  string,
  {
    name: string;
    deps: Set<string>;
    aliases: Map<string, string>;
    paths?: Map<string, string>;
  }
>;
type Row = {
  id: string;
  path: string;
  sha: string;
  size: number | null;
  skipReason: string | null;
};
export async function loadCargo(
  rows: Row[],
  read: (rows: Row[]) => Promise<Map<string, string>>,
) {
  const modules: Crates = new Map(),
    warnings: string[] = [];
  const items = rows.filter((r) => posix.basename(r.path) === 'Cargo.toml');
  let total = 0;
  for (let i = 0; i < items.length; i += 10) {
    const batch = items.slice(i, i + 10).filter((r, j) => {
      modules.set(posix.dirname(r.path), {
        name: '',
        deps: new Set(),
        aliases: new Map(),
        paths: new Map(),
      });
      if (
        i + j >= 100 ||
        r.skipReason ||
        (r.size ?? 0) > 262144 ||
        total >= 4194304
      ) {
        warnings.push(r.path);
        return false;
      }
      return true;
    });
    if (!batch.length) continue;
    const contents = await read(batch);
    for (const row of batch) {
      const src = contents.get(row.id);
      if (
        !src ||
        Buffer.byteLength(src) > 262144 ||
        (total += Buffer.byteLength(src)) > 4194304
      ) {
        warnings.push(row.path);
        continue;
      }
      try {
        const doc = parse(src),
          m = modules.get(posix.dirname(row.path))!;
        const name =
          (isObject(doc.lib) && doc.lib.name) ||
          (isObject(doc.package) && doc.package.name);
        if (typeof name === 'string') m.name = name.replaceAll('-', '_');
        for (const table of [
          doc.dependencies,
          doc['dev-dependencies'],
          doc['build-dependencies'],
        ]) {
          if (!isObject(table)) continue;
          for (const [alias, spec] of Object.entries(table)) {
            const original =
              isObject(spec) && typeof spec.package === 'string'
                ? spec.package
                : alias;
            const key = alias.replaceAll('-', '_');
            m.aliases.set(key, original.replaceAll('-', '_'));
            if (isObject(spec) && typeof spec.path === 'string') {
              const target = posix
                .normalize(posix.join(posix.dirname(row.path), spec.path))
                .replace(/\/$/, '');
              m.paths!.set(
                key,
                posix.isAbsolute(spec.path) ||
                  target === '..' ||
                  target.startsWith('../')
                  ? ''
                  : target,
              );
            } else m.deps.add(key);
          }
        }
      } catch {
        warnings.push(row.path);
      }
    }
  }
  return { modules, warnings };
}
export function location(path: string, modules: Crates) {
  let d = posix.dirname(path);
  while (d !== '.' && d !== '/' && !modules.has(d)) d = posix.dirname(d);
  const rel = posix.relative(d, path).replace(/\.rs$/, '');
  const local = rel
    .replace(/^src\//, '')
    .replace(/(^|\/)mod$/, '')
    .replace(/^(lib|main)$/, '');
  return {
    dir: d,
    scope: local.split('/').join('::'),
    manifest: modules.get(d),
  };
}
