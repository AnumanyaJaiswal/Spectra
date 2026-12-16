import type {
  FileAnalysisResult as Result,
  ExtractedSymbol as Sym,
} from '../../types/analysis.types.js';

import {
  moduleRoot,
  standard,
  builtin,
  type PythonPackages,
} from './packages.js';
import { pythonRoutes } from './routes.js';
// Only resolve unambiguous declarations available in this snapshot.
export function resolvePython(
  files: Result[],
  packages: PythonPackages = new Map(),
) {
  const external = new Map<string, string>(),
    links = new Map<string, string>();
  const roots = new Set<string>();
  for (const f of files) {
    const dir = moduleRoot(f.path, packages);
    const relative = dir === '.' ? f.path : f.path.slice(dir.length + 1);
    roots.add(dir + ':' + relative.replace(/^src\//, '').split(/[./]/)[0]);
  }
  const paths = new Map(files.map((f) => [f.path, f.symbols[0]]));
  const ids = new Map<string, Sym>();
  const names = new Map<string, Sym | null>();
  function bind(scope: string, name: string, target: Sym | null) {
    const key = scope + ':' + name;
    names.set(key, names.has(key) ? null : target);
  }
  for (const file of files)
    for (const s of file.symbols) {
      ids.set(s.id, s);
      if (s.parentId) bind(s.parentId, s.name, s);
      for (const p of s.parameters) bind(s.id, p.name, null);
    }
  function find(file: Result, module: string) {
    const dots = module.match(/^\.+/)?.[0].length ?? 0;
    const dir = file.path.split('/').slice(0, -1);
    if (dots > dir.length) return;
    const rest = module.slice(dots).replaceAll('.', '/');
    const path = dots
      ? [...dir.slice(0, dir.length - dots + 1), rest].filter(Boolean).join('/')
      : rest;
    const root = moduleRoot(file.path, packages);
    const base = root === '.' ? '' : root + '/';
    const candidates = (dots ? [path] : [base + path, base + 'src/' + path])
      .flatMap((p) => [paths.get(p + '.py'), paths.get(p + '/__init__.py')])
      .filter(Boolean);
    return candidates.length === 1 ? candidates[0] : undefined;
  }
  for (const f of files)
    for (const e of f.relationships) {
      if (e.kind !== 'IMPORTS') continue;
      const { scope, localName, importedName } = e.metadata as Record<
        string,
        string
      >;
      let mod = find(f, e.targetName);
      let target: Sym | null | undefined = mod;
      if (importedName !== '*') {
        target = mod && names.get(mod.id + ':' + importedName);
        if (!target) {
          const child = find(
            f,
            e.targetName +
              (e.targetName.endsWith('.') ? '' : '.') +
              importedName,
          );
          if (child) mod = target = child;
        }
      }
      const first = e.targetName.split('.')[0];
      const deps = packages.get(moduleRoot(f.path, packages));
      const evidence =
        first && !roots.has(moduleRoot(f.path, packages) + ':' + first) && !mod
          ? standard.has(first)
            ? 'standard-library'
            : deps?.has(first)
              ? 'manifest'
              : undefined
          : undefined;
      if (evidence) {
        e.resolution = 'EXTERNAL';
        e.metadata = { ...e.metadata, evidence };
      }
      if (mod) {
        e.targetId = mod.id;
        e.resolution = 'RESOLVED';
      }
      if (localName !== '*') {
        const dotted =
          importedName === '*' && e.targetName.startsWith(localName + '.');
        const alias = dotted ? e.targetName : localName,
          key = scope + ':' + alias;
        const duplicate = names.has(key);
        bind(scope, alias, target ?? null);
        if (duplicate) {
          external.delete(key);
          links.delete(key);
        } else if (evidence) external.set(key, evidence);
        else if (mod && !target && importedName !== '*')
          links.set(key, mod.id + ':' + importedName);
      }
    }
  // Resolve re-exports after indexing every file. Stop on cycles.
  for (const [key, start] of links) {
    let k = start;
    for (let i = 0; i < 32; i++) {
      if (names.get(k)) {
        names.set(key, names.get(k)!);
        break;
      }
      if (!links.has(k)) break;
      k = links.get(k)!;
    }
  }
  function lookup(
    scope: Sym | undefined,
    name: string,
    instances?: Map<string, Sym>,
  ) {
    const parts = name.split('.');
    if (parts.length > 32 || !/^[a-zA-Z_]\w*(?:\.[a-zA-Z_]\w*)*$/.test(name))
      return {};
    if (
      scope &&
      parts.length === 2 &&
      ['self', 'cls'].includes(parts[0]) &&
      scope.parameters[0]?.name === parts[0] &&
      ids.get(scope.parentId!)?.kind === 'CLASS'
    )
      return { hit: names.get(scope.parentId + ':' + parts[1]) };
    while (scope) {
      for (let i = parts.length; i > 0; i--) {
        const key = scope.id + ':' + parts.slice(0, i).join('.');
        if (!names.has(key)) continue;
        let hit = names.get(key);
        for (const part of parts.slice(i)) {
          if (!hit) break;
          const owner: Sym = instances?.get(hit.id) ?? hit;
          hit = names.get(owner.id + ':' + part);
        }
        return { hit, evidence: external.get(key) };
      }
      scope = ids.get(scope.parentId ?? '');
      if (scope?.kind === 'CLASS') scope = ids.get(scope.parentId ?? '');
    }
    return { evidence: builtin.has(name) ? 'builtin' : undefined };
  }
  const instances = new Map<string, Sym>();
  for (const variable of ids.values()) {
    const factory = variable.metadata?.factory;
    if (typeof factory === 'string') {
      const target = lookup(ids.get(variable.parentId!), factory).hit;
      if (target?.kind === 'CLASS') instances.set(variable.id, target);
    }
  }
  pythonRoutes(files, (f, n) => lookup(f.symbols[0], n).hit, find);
  for (const f of files)
    for (const e of f.relationships) {
      if (e.kind !== 'CALLS' && e.kind !== 'EXTENDS') continue;
      const src = ids.get(e.sourceId)!;
      const { hit, evidence } = lookup(
        e.kind === 'EXTENDS' ? ids.get(src.parentId!) : src,
        e.targetName,
        instances,
      );
      if (evidence) {
        e.resolution = 'EXTERNAL';
        e.metadata = { ...e.metadata, evidence };
      }
      if (!hit) continue;
      if (e.kind === 'EXTENDS' && hit.kind !== 'CLASS') continue;
      if (
        e.kind === 'CALLS' &&
        !['FUNCTION', 'CLASS', 'METHOD', 'CONSTRUCTOR'].includes(hit.kind)
      )
        continue;
      if (e.kind === 'CALLS' && hit.kind === 'CLASS') e.kind = 'INSTANTIATES';
      e.targetId = hit.id;
      e.resolution = 'RESOLVED';
    }
}
