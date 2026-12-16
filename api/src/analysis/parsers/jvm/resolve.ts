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

export function resolveJvm(files: Result[]) {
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
  for (const f of files) {
    const root = f.symbols[0],
      pkg = String(root.metadata?.packageName ?? '');
    const imports: Index = new Map();
    const member = (s: Sym, name: string) => members.get(s.id + ':' + name);
    for (const e of f.relationships) {
      if (e.kind !== 'IMPORTS' || e.targetName.endsWith('.*')) continue;
      const parts = e.targetName.split('.');
      const owner = single(global.get(parts.slice(0, -1).join('.')));
      const targets =
        global.get(e.targetName) ?? (owner && member(owner, parts.at(-1)!));
      if (!targets?.length) continue;
      const local = String(e.metadata?.localName);
      for (const s of targets) add(imports, local, s);
      if (targets.every((s) => s.fileId === targets[0].fileId)) {
        e.targetId = roots.get(targets[0].fileId)!.id;
        e.resolution = 'RESOLVED';
      }
    }
    function lookup(name: string) {
      return (
        imports.get(name) ??
        global.get(qualify(pkg, name)) ??
        (name.includes('.') ? global.get(name) : undefined)
      );
    }
    function findType(name: string) {
      return single(lookup(type(name))?.filter(isType));
    }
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
      if (target) {
        e.targetId = target.id;
        e.resolution = 'RESOLVED';
      }
    }
  }
}
