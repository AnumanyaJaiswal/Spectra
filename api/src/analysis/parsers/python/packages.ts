import { posix } from 'node:path';
import { readManifest } from '../../../scanner/manifest-detector.js';
export type PythonPackages = Map<string, Set<string>>;
type Row = {
  sha: string;
  id: string;
  path: string;
  size: number | null;
  skipReason: string | null;
};
export async function loadPythonPackages(
  rows: Row[],
  read: (files: Row[]) => Promise<Map<string, string>>,
) {
  const modules: PythonPackages = new Map(),
    warnings: string[] = [];
  const manifests = rows.filter((f) =>
    ['requirements.txt', 'pyproject.toml'].includes(posix.basename(f.path)),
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
        text === undefined ||
        (bytes += Buffer.byteLength(text)) > 4194304 ||
        Buffer.byteLength(text) > 262144
      ) {
        warnings.push(f.path);
        continue;
      }
      try {
        const deps = readManifest(posix.basename(f.path), text).dependencies;
        const set = modules.get(posix.dirname(f.path))!;
        for (const dep of deps) {
          if (!/^[a-z0-9]/i.test(dep.name)) continue;
          if (set.size >= 1000 || dep.name.length > 256) {
            warnings.push(f.path);
            break;
          }
          const name = dep.name.toLowerCase().replace(/[-_.]+/g, '_');
          set.add(aliases.get(name) ?? name);
        }
      } catch {
        warnings.push(f.path);
      }
    }
  }
  return { modules, warnings };
}
export function moduleRoot(path: string, modules: PythonPackages) {
  let dir = posix.dirname(path);
  while (dir !== '.' && dir !== '/') {
    if (modules.has(dir)) return dir;
    dir = posix.dirname(dir);
  }
  return '.';
}
const aliases = new Map(
  Object.entries({
    pillow: 'PIL',
    pyyaml: 'yaml',
    scikit_learn: 'sklearn',
    beautifulsoup4: 'bs4',
    python_dotenv: 'dotenv',
    opencv_python: 'cv2',
    djangorestframework: 'rest_framework',
    psycopg2_binary: 'psycopg2',
    python_dateutil: 'dateutil',
  }),
);
export const standard = new Set(
  'abc argparse array asyncio base64 bisect builtins calendar collections concurrent contextlib contextvars copy csv dataclasses datetime decimal difflib email enum errno functools glob gzip hashlib heapq hmac html http importlib inspect io itertools json logging math multiprocessing operator os pathlib pickle platform pprint queue random re secrets shutil signal socket sqlite3 ssl statistics string subprocess sys tempfile threading time timeit tkinter tomllib traceback types typing unittest urllib uuid warnings weakref xml zipfile zoneinfo'.split(
    ' ',
  ),
);
export const builtin = new Set(
  'abs all any bool bytes callable chr classmethod dict dir enumerate Exception filter float frozenset getattr hasattr hash id input int isinstance issubclass iter KeyError len list map max min next object open ord pow print property range repr reversed round RuntimeError set setattr slice sorted staticmethod str sum super tuple type TypeError ValueError zip'.split(
    ' ',
  ),
);
