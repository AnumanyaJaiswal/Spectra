import { refine } from './refinement.js';
import { jvmRole } from './report.js';
import { springRoutes } from './spring.js';
import { externalEvidence, moduleRoot, type JvmModules } from './modules.js';
import type {
  FileAnalysisResult as Result,
  ExtractedSymbol as Sym,
} from '../../types/analysis.types.js';
type Index = Map<string, Sym[]>;
const add = (map: Index, key: string, s: Sym) => {
  const list = map.get(key) ?? [];
  list.push(s);
  map.set(key, list);
};
const qualify = (pkg: string, name: string) => (pkg ? pkg + '.' + name : name);
const type = (name: string) =>
  name.replace(/<.*$/, '').replace(/\?$/, '').trim();
const isType = (s: Sym) => ['CLASS', 'INTERFACE', 'ENUM'].includes(s.kind);
function single(items: Sym[] | undefined) {
  return items?.length === 1 ? items[0] : undefined;
}

export function resolveJvm(files: Result[], modules: JvmModules = new Map()) {
  const roles = new Map(files.map((f) => [f.fileId, jvmRole(f.path)]));
  const locations = new Map(
    files.map((f) => [f.fileId, moduleRoot(f.path, modules)]),
  );

  const ids = new Map<string, Sym>(),
    roots = new Map<string, Sym>(),
    global: Index = new Map(),
    members: Index = new Map();
  for (const f of files) {
    const root = f.symbols[0];
    roots.set(f.fileId, root);
    const pkg = String(root.metadata?.packageName ?? '');
    for (const s of f.symbols) {
      ids.set(s.id, s);
      if (s.parentId) add(members, s.parentId + ':' + s.name, s);
      if (s.parentId === root.id) add(global, qualify(pkg, s.name), s);
    }
  }
  const typesByFile = new Map<string, (name: string) => Sym | undefined>();
  for (const f of files) {
    const root = f.symbols[0],
      pkg = String(root.metadata?.packageName ?? '');
    f.routes = springRoutes(f);
    const dir = locations.get(f.fileId)!;
    const deps = modules.get(dir) ?? new Set<string>();
    const external = new Map<string, string>();
    const wildcards: string[] = [];
    function index(name: string) {
      const all = global.get(name);
      if (!all) return;
      const same = all.filter(
        (t) =>
          locations.get(t.fileId) === dir &&
          (roles.get(t.fileId) === 'application' ||
            roles.get(t.fileId) === roles.get(f.fileId)),
      );
      const local = same.filter((t) => t.fileId === f.fileId);
      if (local.length) return local;
      if (same.length) return same;
      // Do not guess across unrelated modules.
    }
    const imports: Index = new Map();
    const member = (s: Sym, name: string) => members.get(s.id + ':' + name);
    for (const e of f.relationships) {
      if (e.kind !== 'IMPORTS') continue;
      if (e.targetName.endsWith('.*')) {
        wildcards.push(e.targetName.slice(0, -2));
        const evidence = externalEvidence(e.targetName, deps);
        if (evidence) {
          e.resolution = 'EXTERNAL';
          e.metadata = { ...e.metadata, evidence };
        }
        continue;
      }
      const parts = e.targetName.split('.');
      const owner = single(index(parts.slice(0, -1).join('.')));
      const targets =
        index(e.targetName) ?? (owner && member(owner, parts.at(-1)!));
      if (!targets?.length) {
        const evidence = externalEvidence(e.targetName, deps);
        if (evidence && !global.has(e.targetName)) {
          e.resolution = 'EXTERNAL';
          e.metadata = { ...e.metadata, evidence };
          external.set(String(e.metadata.localName), evidence);
        }
        continue;
      }
      const local = String(e.metadata?.localName);
      for (const s of targets) add(imports, local, s);
      if (targets.every((s) => s.fileId === targets[0].fileId)) {
        e.targetId = roots.get(targets[0].fileId)!.id;
        e.resolution = 'RESOLVED';
      }
    }
    function lookup(name: string) {
      if (external.has(name)) return;
      return (
        imports.get(name) ??
        index(qualify(pkg, name)) ??
        (name.includes('.') ? index(name) : undefined) ??
        wildcards.flatMap((w) => index(qualify(w, name)) ?? [])
      );
    }
    function findType(name: string) {
      return single(lookup(type(name))?.filter(isType));
    }
    typesByFile.set(f.fileId, findType);
    function candidates(src: Sym, name: string): Sym[] | undefined {
      const dot = name.lastIndexOf('.');
      const receiver = dot < 0 ? '' : name.slice(0, dot);
      const method = name.slice(dot + 1);
      let scope: Sym | undefined = src;
      while (scope) {
        if (receiver === 'this' && isType(scope)) return member(scope, method);
        const param = scope.parameters.find(
          (p) => p.name === (receiver || method),
        );
        const local = member(scope, receiver || method);
        if (param || local) {
          if (!receiver) return param ? undefined : local;
          const s = single(local);
          const declared = param?.type ?? s?.returnType;
          const t =
            param || !s || !isType(s)
              ? findType(
                  declared && declared !== 'var'
                    ? declared
                    : String(s?.metadata?.inferredType ?? ''),
                )
              : s;
          return t ? member(t, method) : undefined;
        }
        scope = scope.parentId ? ids.get(scope.parentId) : undefined;
      }
      if (!receiver) return lookup(method);
      const t = findType(receiver);
      return t ? member(t, method) : lookup(name);
    }
    for (const e of f.relationships) {
      if (e.kind === 'CONTAINS' || e.kind === 'IMPORTS') continue;
      let target: Sym | undefined;
      if (e.kind === 'CALLS') {
        const options =
          candidates(
            ids.get(e.sourceId)!,
            e.targetName.replaceAll('?.', '.'),
          ) ?? [];
        const arity = Number(e.metadata?.arity);
        target = single(
          options.filter((s) => {
            if (isType(s)) return true;
            if (!['FUNCTION', 'METHOD'].includes(s.kind)) return false;
            return (
              arity >=
                s.parameters.filter((p) => !p.optional && !p.isRest).length &&
              (arity <= s.parameters.length ||
                s.parameters.some((p) => p.isRest))
            );
          }),
        );
        if (target && isType(target)) e.kind = 'INSTANTIATES';
      } else target = findType(e.targetName);
      if (!target) {
        const head = type(e.targetName).split('.')[0];
        const evidence =
          external.get(head) ?? externalEvidence(e.targetName, deps);
        if (
          evidence &&
          !global.has(e.targetName) &&
          !index(qualify(pkg, head))
        ) {
          e.resolution = 'EXTERNAL';
          e.metadata = { ...e.metadata, evidence };
        }
      }
      if (target) {
        e.targetId = target.id;
        e.resolution = 'RESOLVED';
      }
    }
  }
  // Walk resolved base types only. A closer declaration hides a more distant one.
  const parents: Index = new Map();
  for (const f of files)
    for (const e of f.relationships) {
      if ((e.kind === 'EXTENDS' || e.kind === 'IMPLEMENTS') && e.targetId)
        add(parents, e.sourceId, ids.get(e.targetId)!);
    }
  for (const f of files) {
    const root = f.symbols[0];
    for (const e of f.relationships) {
      if (
        e.kind !== 'CALLS' ||
        e.resolution !== 'UNRESOLVED' ||
        !/^(this\.|super\.)?[\w$]+$/.test(e.targetName)
      )
        continue;
      const src = ids.get(e.sourceId)!;
      const cls = ids.get(src.parentId ?? '');
      if (!cls || !isType(cls)) continue;
      const name = e.targetName.split('.').at(-1)!;
      if (
        !e.targetName.startsWith('super.') &&
        (members.has(cls.id + ':' + name) ||
          members.has(src.id + ':' + name) ||
          src.parameters.some((p) => p.name === name))
      )
        continue;
      let level = parents.get(cls.id) ?? [];
      const seen = new Set([cls.id]);
      while (level.length && seen.size < 128) {
        const next: Sym[] = [],
          hits: Sym[] = [];
        for (const base of level) {
          if (seen.has(base.id)) continue;
          seen.add(base.id);
          hits.push(...(members.get(base.id + ':' + name) ?? []));
          next.push(...(parents.get(base.id) ?? []));
        }
        if (hits.length) {
          const hit = single(
            hits.filter(
              (t) =>
                t.kind === 'METHOD' &&
                t.parameters.length === e.metadata?.arity &&
                t.metadata?.private !== true,
            ),
          );
          if (hit) {
            e.targetId = hit.id;
            e.resolution = 'RESOLVED';
          }
          break;
        }
        level = next;
      }
    }
    refine(
      f,
      modules.get(locations.get(f.fileId)!) ?? new Set(),
      ids,
      members,
      typesByFile.get(f.fileId)!,
      typesByFile,
    );
    // Add one dependency per target file, without duplicating explicit imports.
    const linked = new Set(
      f.relationships
        .filter((e) => e.kind === 'IMPORTS' && e.targetId)
        .map((e) => e.targetId),
    );
    function depend(
      symbol: Sym | undefined,
      via: string,
      line: Sym['range'] | null,
    ) {
      if (!symbol || symbol.fileId === f.fileId) return;
      const dest = roots.get(symbol.fileId)!;
      if (linked.has(dest.id)) return;
      linked.add(dest.id);
      f.relationships.push({
        kind: 'DEPENDS_ON',
        sourceId: root.id,
        targetId: dest.id,
        targetName: dest.qualifiedName,
        resolution: 'RESOLVED',
        range: line,
        metadata: { via, jvmRole: roles.get(f.fileId) },
      });
    }
    for (const e of [...f.relationships]) {
      if (
        e.resolution === 'RESOLVED' &&
        e.targetId &&
        ['CALLS', 'EXTENDS', 'IMPLEMENTS', 'INSTANTIATES'].includes(e.kind)
      )
        depend(ids.get(e.targetId), e.kind, e.range);
    }
    for (const s of f.symbols) {
      for (const t of [s.returnType, ...s.parameters.map((p) => p.type)]) {
        if (t)
          depend(
            typesByFile.get(f.fileId)!(t.replace(/\[\]$/, '')),
            'TYPE',
            s.range,
          );
      }
    }
  }
}
