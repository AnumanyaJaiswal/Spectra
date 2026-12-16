// Maven, Gradle dependencies aur modules identify karna

import { posix } from 'node:path';
import { readManifest } from '../../../scanner/manifest-detector.js';
export type JvmModules = Map<string, Set<string>>;
type Row = {
  sha: string;
  id: string;
  path: string;
  size: number | null;
  skipReason: string | null;
};
export async function loadJvmModules(
  rows: Row[],
  read: (files: Row[]) => Promise<Map<string, string>>,
) {
  const modules: JvmModules = new Map(),
    warnings: string[] = [];
  const manifests = rows.filter((f) =>
    ['pom.xml', 'build.gradle', 'build.gradle.kts'].includes(
      posix.basename(f.path),
    ),
  );
  let bytes = 0;
  for (let i = 0; i < manifests.length; i += 10) {
    const batch = manifests.slice(i, i + 10).filter((f, j) => {
      const dir = posix.dirname(f.path);
      if (!modules.has(dir)) modules.set(dir, new Set());
      if (
        i + j >= 100 ||
        f.skipReason ||
        (f.size ?? 0) > 262144 ||
        bytes >= 4194304
      ) {
        warnings.push(f.path);
        return false;
      }
      return true;
    });
    if (!batch.length) continue;
    const texts = await read(batch);
    for (const f of batch) {
      const text = texts.get(f.id);
      if (
        !text ||
        (bytes += Buffer.byteLength(text)) > 4194304 ||
        Buffer.byteLength(text) > 262144 ||
        /<!DOCTYPE/i.test(text)
      ) {
        warnings.push(f.path);
        continue;
      }
      try {
        const deps = readManifest(posix.basename(f.path), text).dependencies;
        const set = modules.get(posix.dirname(f.path))!;
        for (const dep of deps) {
          if (set.size >= 1000 || dep.name.length > 256) {
            warnings.push(f.path);
            break;
          }
          set.add(dep.name);
        }
      } catch {
        warnings.push(f.path);
      }
    }
  }
  return { modules, warnings };
}
export function moduleRoot(path: string, modules: JvmModules) {
  let dir = posix.dirname(path);
  while (dir !== '.' && dir !== '/') {
    if (modules.has(dir)) return dir;
    dir = posix.dirname(dir);
  }
  return path.match(/^(.*)\/src\/(?:main|test|androidTest)\//)?.[1] ?? '.';
}
export function externalEvidence(name: string, deps: Set<string>) {
  if (/^(?:java|kotlin)\./.test(name)) return 'standard-library';
  for (const dep of deps) {
    const [group, artifact] = dep.split(':');
    if (group.length > 2 && group.includes('.') && name.startsWith(group + '.'))
      return dep;
    if (
      group === 'org.springframework.boot' &&
      name.startsWith('org.springframework.')
    )
      return dep;
    if (dep === 'joda-time:joda-time' && name.startsWith('org.joda.time.'))
      return dep;
    if (group === 'junit' && name.startsWith('org.junit.')) return dep;
    if (group === 'org.jetbrains.kotlinx' && name.startsWith('kotlinx.'))
      return dep;
    if (
      artifact?.endsWith('starter-test') &&
      group === 'org.springframework.boot' &&
      /^(org\.junit\.jupiter|org\.assertj|org\.mockito|org\.hamcrest)\./.test(
        name,
      )
    )
      return dep;
  }
}
