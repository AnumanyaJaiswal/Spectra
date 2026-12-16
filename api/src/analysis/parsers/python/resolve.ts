import type {
  FileAnalysisResult as Result,
  ExtractedSymbol as Sym,
} from '../../types/analysis.types.js';

// Only resolve unambiguous declarations available in this snapshot.
export function resolvePython(files: Result[]) {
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
    const candidates = (dots ? [path] : [path, 'src/' + path])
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
      if (mod) {
        e.targetId = mod.id;
        e.resolution = 'RESOLVED';
      }
      if (localName !== '*') {
        const dotted =
          importedName === '*' && e.targetName.startsWith(localName + '.');
        bind(scope, dotted ? e.targetName : localName, target ?? null);
      }
    }
  for (const f of files)
    for (const e of f.relationships) {
      if (e.kind !== 'CALLS' && e.kind !== 'EXTENDS') continue;
      const src = ids.get(e.sourceId)!;
      let scope: Sym | undefined =
        e.kind === 'EXTENDS' ? ids.get(src.parentId!) : src;
      const parts = e.targetName.split('.');
      let hit: Sym | null | undefined;
      if (
        parts.length === 2 &&
        ['self', 'cls'].includes(parts[0]) &&
        src.parameters[0]?.name === parts[0] &&
        ids.get(src.parentId!)?.kind === 'CLASS'
      ) {
        hit = names.get(src.parentId + ':' + parts[1]);
      } else {
        while (scope) {
          const prefix = scope.id + ':';
          if (names.has(prefix + e.targetName)) {
            hit = names.get(prefix + e.targetName);
            break;
          }
          const moduleKey = prefix + parts.slice(0, -1).join('.');
          if (parts.length > 2 && names.has(moduleKey)) {
            const module = names.get(moduleKey);
            hit = module && names.get(module.id + ':' + parts.at(-1));
            break;
          }
          if (names.has(prefix + parts[0])) {
            hit = names.get(prefix + parts[0]);
            if (parts.length === 2 && hit)
              hit = names.get(hit.id + ':' + parts[1]);
            else if (parts.length > 2) hit = null;
            break;
          }
          scope = ids.get(scope.parentId ?? '');
          if (scope?.kind === 'CLASS') scope = ids.get(scope.parentId ?? '');
        }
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
