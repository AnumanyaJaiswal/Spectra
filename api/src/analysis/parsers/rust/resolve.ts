import type {
  FileAnalysisResult as File,
  ExtractedSymbol as Sym,
} from '../../types/analysis.types.js';
import { location, type Crates } from './cargo.js';
import { routes } from './routes.js';
const join = (...parts: string[]) => parts.filter(Boolean).join('::');
const std = new Set(
  'std core alloc Vec String Option Result Box Some None Ok Err Default ToString println! print! format! vec! panic! assert! assert_eq! dbg! todo! unreachable!'.split(
    ' ',
  ),
);
export function resolveRust(files: File[], modules: Crates = new Map()) {
  const ids = new Map<string, Sym>(),
    index = new Map<string, Sym[]>(),
    vars = new Map<string, Sym[]>(),
    loc = new Map(files.map((f) => [f, location(f.path, modules)]));
  function add(map: Map<string, Sym[]>, key: string, s: Sym) {
    const a = map.get(key) ?? [];
    a.push(s);
    map.set(key, a);
  }
  for (const f of files) {
    const { dir, scope } = loc.get(f)!;
    for (const s of f.symbols) {
      ids.set(s.id, s);
      if (s.metadata?.local) {
        add(vars, s.parentId + ':' + s.name, s);
        continue;
      }
      if (s.kind === 'FILE' && !scope) continue;
      add(index, dir + ':' + join(scope, String(s.metadata?.key ?? '')), s);
    }
  }
  for (const f of files) {
    const { dir, scope: base, manifest } = loc.get(f)!;
    const aliases = new Map<string, string | null>();
    for (const e of f.relationships)
      if (e.kind === 'IMPORTS' && e.metadata?.alias) {
        const k = join(String(e.metadata.scope), String(e.metadata.alias));
        aliases.set(k, aliases.has(k) ? null : e.targetName);
      }
    function lookup(
      raw: string,
      scope: string,
      src: Sym,
      at = 0,
      depth = 0,
      importing = false,
    ): { hit?: Sym; external?: string } {
      if (depth > 6 || raw.length > 512) return {};
      let name = raw
        .replace(/^::/, '')
        .replace(/::<[^<>]*>/g, '')
        .replace(/\s/g, '');
      const dot = name.match(/^(\w+)\.(\w+)$/);
      if (dot) {
        const v = vars
          .get(src.id + ':' + dot[1])
          ?.filter(
            (v) =>
              Number(v.metadata?.from) <= at && at < Number(v.metadata?.to),
          )
          .at(-1);
        let t =
          dot[1] === 'self'
            ? String(src.metadata?.impl ?? '')
            : String(
                v?.metadata?.type ??
                  src.parameters.find((p) => p.name === dot[1])?.type ??
                  '',
              );
        if (!t && typeof v?.metadata?.factory === 'string') {
          const factory = v.metadata.factory;
          const result = lookup(factory, scope, src, at, depth + 1);
          if (result.external) return result;
          const ret = result.hit?.returnType;
          if (ret === 'Self' || factory.endsWith('::new'))
            t = factory.split('::').slice(0, -1).join('::');
          else if (ret) t = ret;
        }
        if (!t) return {};
        name = t.replace(/^&(?:mut\s+)?/, '').split('<')[0] + '::' + dot[2];
      }
      if (!/^[\w:]+!?$/.test(name)) {
        const chain = name.match(/^([\w:]+)\(.*\)\.\w+$/);
        if (chain) {
          const first = lookup(chain[1], scope, src, at, depth + 1);
          if (first.external) return first;
          if (first.hit?.returnType === 'Self')
            return lookup(
              chain[1].split('::').slice(0, -1).join('::') +
                '::' +
                name.split('.').at(-1),
              scope,
              src,
              at,
              depth + 1,
            );
        }
        return {};
      }
      if (name.startsWith('Self::'))
        name = name.replace(/^Self/, String(src.metadata?.impl ?? 'Self'));
      if (name === 'Self') name = String(src.metadata?.impl ?? 'Self');
      if (
        !importing &&
        !dot &&
        !name.includes('::') &&
        (src.parameters.some((p) => p.name === name) ||
          vars
            .get(src.id + ':' + name)
            ?.some(
              (v) =>
                Number(v.metadata?.from) <= at && at < Number(v.metadata?.to),
            ))
      )
        return {};
      const local = join(base, scope);
      let head = name.split('::')[0];
      const alias = aliases.get(join(scope, head));
      if (!importing && alias === null) return {};
      if (!importing && alias) name = alias + name.slice(head.length);
      head = name.split('::')[0];
      let path = name;
      if (head === 'crate' || head === manifest?.name)
        path = name.split('::').slice(1).join('::');
      else if (head === 'self' || head === 'super') {
        const parts = name.split('::'),
          prefix = local ? local.split('::') : [];
        if (parts[0] === 'self') parts.shift();
        while (parts[0] === 'super') {
          if (!prefix.length) return {};
          prefix.pop();
          parts.shift();
        }
        path = join(...prefix, ...parts);
      } else if (!importing && !alias) path = join(local, name);
      const externalCrates = [...modules].filter(
        ([d, m]) =>
          d !== dir &&
          m.name &&
          m.name === (manifest?.aliases.get(head) ?? head),
      );
      const localPath = manifest?.aliases.has(head) && !manifest.deps.has(head);
      if (localPath && externalCrates.length !== 1) return {};
      const hits = localPath
        ? (index.get(
            externalCrates[0][0] + ':' + name.split('::').slice(1).join('::'),
          ) ?? [])
        : (index.get(dir + ':' + path.replace(/!$/, '')) ?? []);
      if (hits.length) {
        const same = hits.filter((s) => s.fileId === f.fileId);
        return {
          hit:
            same.length === 1
              ? same[0]
              : hits.length === 1
                ? hits[0]
                : undefined,
        };
      }
      if (
        std.has(head) ||
        manifest?.deps.has(head) ||
        ['axum', 'rocket'].includes(head)
      )
        return { external: manifest?.aliases.get(head) ?? head };
      return {};
    }
    let i = 0;
    for (const e of f.relationships) {
      if (e.kind === 'CONTAINS') continue;
      const scope = String(e.metadata?.scope ?? ''),
        src = ids.get(e.sourceId)!;
      const at = Number(e.metadata?.at ?? 0);
      if (e.kind === 'IMPLEMENTS') {
        const type = lookup(String(e.metadata?.impl), scope, src).hit;
        if (!type) continue;
        e.sourceId = type.id;
      }
      const result = lookup(
        e.targetName,
        scope,
        src,
        at,
        0,
        e.kind === 'IMPORTS' && !e.metadata?.module,
      );
      if (e.kind === 'CALLS') {
        const call = f.calls[i++];
        routes(
          f,
          call,
          src,
          (n) => lookup(n, scope, src, at),
          aliases,
          manifest?.aliases,
        );
      }
      if (result.external) {
        e.resolution = 'EXTERNAL';
        continue;
      }
      const hit = result.hit;
      if (!hit) continue;
      if (
        e.kind === 'CALLS' &&
        !['FUNCTION', 'METHOD', 'CLASS', 'CONSTANT'].includes(hit.kind)
      )
        continue;
      if (e.kind === 'CALLS' && hit.kind === 'CLASS') e.kind = 'INSTANTIATES';
      e.resolution = 'RESOLVED';
      e.targetId = hit.id;
    }
  }
}
