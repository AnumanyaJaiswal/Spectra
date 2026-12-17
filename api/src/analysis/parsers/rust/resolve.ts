import type {
  FileAnalysisResult as File,
  ExtractedSymbol as Sym,
} from '../../types/analysis.types.js';
import { location, type Crates } from './cargo.js';
import { routes } from './routes.js';
const join = (...parts: string[]) => parts.filter(Boolean).join('::');
const std = new Set(
  'std core alloc Vec String Option Result Box Some None Ok Err Default ToString println! print! format! vec! panic! assert! assert_eq! dbg! todo! unreachable! write! writeln! eprint! eprintln! assert_ne! debug_assert! debug_assert_eq! debug_assert_ne! matches! format_args! concat! stringify! env! option_env! include! include_str! include_bytes! module_path! file! line! column! cfg! compile_error! unimplemented! From Into TryFrom TryInto AsRef AsMut Iterator IntoIterator FromIterator Extend Clone Copy Send Sync Sized Unpin Drop Eq PartialEq Ord PartialOrd ToOwned Fn FnMut FnOnce drop str bool char u8 u16 u32 u64 u128 usize i8 i16 i32 i64 i128 isize f32 f64'.split(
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
  const externalExports = new Map<string, string | null>();
  const globs = new Map<string, Set<string>>();
  function viaGlob(dir: string, path: string) {
    const found = new Set<Sym>();
    const parts = path.split('::');
    for (let i = parts.length - 1; i >= 0; i--) {
      const sources = globs.get(dir + ':' + parts.slice(0, i).join('::'));
      if (!sources) continue;
      if (sources.size > 64) return [];
      for (const source of sources) {
        const suffix = parts.slice(i).join('::');
        const key = source + suffix;
        const link = exports.get(key);
        const resolved = link
          ? source.slice(0, source.indexOf(':') + 1) + link
          : key;
        for (const symbol of index.get(resolved) ?? []) {
          if (symbol.isExported) found.add(symbol);
        }
      }
    }
    return [...found];
  }
  const exports = new Map<string, string | null>();
  for (const f of files) {
    const { dir, scope } = loc.get(f)!;
    for (const e of f.relationships) {
      if (!e.metadata?.reexport || !e.metadata.alias) continue;
      const local = join(scope, String(e.metadata.scope ?? ''));
      const key = dir + ':' + join(local, String(e.metadata.alias));
      const parts = e.targetName.split('::');
      const prefix = local ? local.split('::') : [];
      if (parts[0] === 'crate') {
        parts.shift();
        prefix.length = 0;
      } else if (parts[0] === 'self') parts.shift();
      else if (parts[0] === 'super') {
        while (parts[0] === 'super' && prefix.length) {
          prefix.pop();
          parts.shift();
        }
        if (parts[0] === 'super') continue;
      } else if (
        e.metadata.alias === '*' &&
        modules.get(dir)?.paths?.get(parts[0])
      ) {
        const dest = modules.get(dir)!.paths!.get(parts.shift()!)!;
        const key = dir + ':' + local;
        const set = globs.get(key) ?? new Set<string>();
        parts.pop();
        set.add(dest + ':' + (parts.length ? parts.join('::') + '::' : ''));
        globs.set(key, set);
        continue;
      } else if (
        modules.get(dir)?.deps.has(parts[0]) &&
        e.metadata.alias !== '*'
      ) {
        externalExports.set(key, externalExports.has(key) ? null : parts[0]);
        continue;
      } else continue;
      if (e.metadata.alias === '*') {
        parts.pop();
        const key = dir + ':' + local;
        const set = globs.get(key) ?? new Set<string>();
        const from = join(...prefix, ...parts);
        set.add(dir + ':' + (from ? from + '::' : ''));
        globs.set(key, set);
        continue;
      }
      exports.set(key, exports.has(key) ? null : join(...prefix, ...parts));
    }
    for (const s of f.symbols) {
      ids.set(s.id, s);
      if (s.metadata?.local) {
        add(vars, s.parentId + ':' + s.name, s);
        continue;
      }
      if (
        s.kind === 'FILE' &&
        !scope &&
        (f.path === 'src/lib.rs' || f.path.endsWith('/src/lib.rs'))
      )
        add(index, dir + ':', s);
      if (
        s.kind === 'FILE' &&
        (!scope ||
          (/(^|\/)build\.rs$/.test(f.path) &&
            scope === 'build' &&
            !f.path.endsWith('src/build.rs')))
      )
        continue;
      add(index, dir + ':' + join(scope, String(s.metadata?.key ?? '')), s);
    }
  }
  for (const f of files) {
    const { dir, scope: base, manifest } = loc.get(f)!;
    const stars = f.relationships.filter(
      (e) =>
        e.kind === 'IMPORTS' &&
        e.metadata?.alias === '*' &&
        !e.metadata?.reexport,
    );
    const macroUses = f.relationships.filter((e) => e.metadata?.macroUse);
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
      const fieldCall = name.match(/^self\.(\w+)\.(\w+)$/);
      if (fieldCall && src.metadata?.impl) {
        const field = lookup(
          'Self::' + fieldCall[1],
          scope,
          src,
          at,
          depth + 1,
        ).hit;
        if (
          field?.kind !== 'PROPERTY' ||
          typeof field.metadata?.type !== 'string'
        )
          return {};
        return lookup(
          field.metadata.type.replace(/^&(?:mut\s+)?/, '').split('<')[0] +
            '::' +
            fieldCall[2],
          scope,
          src,
          at,
          depth + 1,
        );
      }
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
      const alias = aliases.get(join(scope, head.replace(/!$/, '')));
      if (!importing && alias === null) return {};
      if (!importing && alias)
        name = alias + name.slice(head.replace(/!$/, '').length);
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
      const localPath = manifest?.aliases.has(head) && !manifest.deps.has(head);
      let dest = dir;
      if (localPath) {
        const target = manifest?.paths?.get(head);
        if (!target || !modules.has(target) || !modules.get(target)?.name)
          return {};
        dest = target;
        path = name.split('::').slice(1).join('::');
      }
      path = path.replace(/!$/, '');
      if (importing && path.endsWith('::*')) path = path.slice(0, -3);
      if (importing && path === '*' && name.endsWith('::*')) path = '';
      let hits = index.get(dest + ':' + path) ?? [];
      for (let pass = 0; !hits.length && pass < 6; pass++) {
        const parts = path.split('::');
        let changed = false;
        for (let n = parts.length; n > 0; n--) {
          const key = dest + ':' + parts.slice(0, n).join('::');
          if (externalExports.has(key)) {
            const external = externalExports.get(key);
            return external ? { external } : {};
          }
          if (!exports.has(key)) continue;
          const link = exports.get(key);
          if (!link) return {};
          path = join(link, ...parts.slice(n));
          if (path.length > 512) return {};
          hits = index.get(dest + ':' + path) ?? [];
          changed = true;
          break;
        }
        if (!changed) break;
      }
      if (!hits.length) hits = viaGlob(dest, path);
      if (
        !hits.length &&
        !importing &&
        !alias &&
        !name.includes('::') &&
        stars.length <= 32
      ) {
        const matches = new Set<Sym>();
        for (const star of stars) {
          if (star.metadata?.scope !== scope) continue;
          const from = star.targetName.replace(/::\*$/, '');
          if (!/^(crate|super|self)(::|$)/.test(from)) continue;
          const candidate = lookup(
            join(from, name),
            scope,
            src,
            at,
            depth + 1,
            true,
          );
          if (candidate.hit) matches.add(candidate.hit);
        }
        if (matches.size > 1) return {};
        hits = [...matches];
      }
      if (raw.endsWith('!')) {
        hits = hits.filter((s) => s.metadata?.macro);
        if (
          !hits.length &&
          !alias &&
          !name.includes('::') &&
          macroUses.length <= 32
        ) {
          const candidates = new Set<Sym>();
          for (const e of macroUses) {
            if (e.metadata?.scope !== scope) continue;
            const from = manifest?.paths?.get(e.targetName);
            if (!from) continue;
            const key = name.slice(0, -1);
            for (const s of [
              ...(index.get(from + ':' + key) ?? []),
              ...viaGlob(from, key),
            ]) {
              if (
                s.metadata?.macro &&
                s.decorators.some((d) =>
                  ['proc_macro', 'macro_export'].includes(d.name),
                )
              )
                candidates.add(s);
            }
          }
          hits = [...candidates];
        }
      }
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
        (!localPath &&
          !alias &&
          !importing &&
          std.has(head) &&
          !index.has(dir + ':' + join(local, head))) ||
        ['std', 'core', 'alloc'].includes(head) ||
        manifest?.deps.has(head) ||
        (!localPath &&
          head !== manifest?.name &&
          ['axum', 'rocket'].includes(head))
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
