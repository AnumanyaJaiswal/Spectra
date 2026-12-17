import { posix } from 'node:path';
import type {
  FileAnalysisResult as File,
  ExtractedSymbol as Sym,
} from '../../types/analysis.types.js';
import { nearest, type GoModules } from './modules.js';
import { goRoutes } from './routes.js';
type Ref = { hit?: Sym; external?: string };
const std = new Set(
  'archive/tar archive/zip bufio bytes cmp compress/gzip context crypto/rand crypto/sha256 crypto/tls database/sql embed encoding/base64 encoding/hex encoding/json encoding/xml errors flag fmt hash html html/template image io io/fs io/ioutil log log/slog maps math math/rand math/big net net/http net/http/httptest net/url os os/exec os/signal path path/filepath reflect regexp runtime slices sort strconv strings sync sync/atomic syscall testing text/template time unicode unicode/utf8 unsafe'.split(
    ' ',
  ),
);
const builtin = new Set(
  'append cap clear close complex copy delete imag len make max min new panic print println real recover byte bool string int int8 int16 int32 int64 uint uint8 uint16 uint32 uint64 float32 float64 rune uintptr'.split(
    ' ',
  ),
);
const pkg = (f: File) =>
  posix.dirname(f.path) + ':' + f.symbols[0].metadata?.pkg;
const plain = (t: string) => t.replace(/^\*/, '').split('[')[0];
export function resolveGo(files: File[], modules: GoModules = new Map()) {
  const paths = new Map<string, File[]>(),
    ids = new Map<string, Sym>(),
    owners = new Map<string, File>(),
    index = new Map<string, Sym[]>(),
    locals = new Map<string, Sym[]>();
  type Import = { files?: File[]; external?: string };
  const aliases = new Map<File, Map<string, Import>>();
  function add<T>(map: Map<string, T[]>, k: string, x: T) {
    const arr = map.get(k) ?? [];
    arr.push(x);
    map.set(k, arr);
  }
  for (const f of files) {
    owners.set(f.fileId, f);
    const { dir, mod } = nearest(f.path, modules);
    if (mod?.name && !f.path.endsWith('_test.go'))
      add(
        paths,
        posix.join(mod.name, posix.relative(dir, posix.dirname(f.path))),
        f,
      );
    for (const s of f.symbols) {
      ids.set(s.id, s);
      if (s.parentId === f.symbols[0].id)
        add(
          index,
          pkg(f) +
            ':' +
            (s.metadata?.receiver ? s.metadata.receiver + '.' : '') +
            s.name,
          s,
        );
      else if (s.parentId) add(locals, s.parentId + ':' + s.name, s);
    }
  }
  for (const f of files) {
    const { mod } = nearest(f.path, modules);
    const imports = new Map<string, Import>();
    aliases.set(f, imports);
    for (const e of f.relationships) {
      if (e.kind !== 'IMPORTS') continue;
      const path = e.targetName,
        targets = paths.get(path) ?? [];
      const local =
        targets.length && targets.every((t) => pkg(t) === pkg(targets[0]))
          ? targets
          : undefined;
      const under = (root: string) =>
        path === root || path.startsWith(root + '/');
      const name = String(
        e.metadata?.alias ??
          local?.[0].symbols[0].metadata?.pkg ??
          path
            .replace(/\/v\d+$/, '')
            .split('/')
            .at(-1),
      );
      const binding: Import = {};
      if (local) {
        binding.files = local;
        e.resolution = 'RESOLVED';
        e.targetId = local[0].symbols[0].id;
        e.metadata = { ...e.metadata, packageFiles: local.map((t) => t.path) };
      } else if (
        !targets.length &&
        !(mod?.name && under(mod.name)) &&
        (std.has(path) ||
          [...(mod?.requires ?? [])].some(under) ||
          [
            'github.com/gin-gonic/gin',
            'github.com/labstack/echo/v4',
            'github.com/labstack/echo/v5',
          ].includes(path))
      ) {
        e.resolution = 'EXTERNAL';
        binding.external = path;
      }
      if (name !== '_' && name !== '.')
        imports.set(name, imports.has(name) ? {} : binding);
    }
  }
  function symbol(f: File, name: string) {
    const all = (index.get(pkg(f) + ':' + name) ?? []).filter(
      (s) =>
        f.path.endsWith('_test.go') ||
        !owners.get(s.fileId)!.path.endsWith('_test.go'),
    );
    return all.length === 1 ? all[0] : undefined;
  }
  function typed(f: File, t: string, member: string): Ref {
    if (!t) return {};
    const parts = plain(t).split('.');
    if (parts.length > 2) return {};
    const imp = parts.length === 2 ? aliases.get(f)?.get(parts[0]) : undefined;
    if (imp?.external) return { external: imp.external };
    if (parts.length === 2 && !imp?.files) return {};
    const dest = imp?.files?.[0] ?? f;
    if (dest !== f && !/^\p{Lu}/u.test(member)) return {};
    const type = parts.at(-1)!;
    const direct = symbol(dest, type + '.' + member);
    if (direct) return { hit: direct };
    const cls = symbol(dest, type);
    if (!cls) return {};
    const spec = locals.get(cls.id + ':' + member);
    if (spec?.length === 1) return { hit: spec[0] };
    return {};
  }
  function lookup(src: Sym, name: string, at: number): Ref {
    const f = owners.get(src.fileId)!;
    const [head, method, ...more] = name.replace(/\[[^\]]+\]$/, '').split('.');
    if (more.length || !head) return {};
    if (src.metadata?.receiverName === head && method)
      return typed(f, String(src.metadata.receiver), method);
    const param = src.parameters.find((p) => p.name === head);
    const local = (locals.get(src.id + ':' + head) ?? []).filter(
      (s) => Number(s.metadata?.from) <= at && at < Number(s.metadata?.to),
    );
    const variable = local.at(-1) ?? (!param ? symbol(f, head) : undefined);
    if (!variable && !param && index.has(pkg(f) + ':' + head)) return {};
    if (variable || param) {
      if (!method) return { hit: variable };
      const origin = variable ? owners.get(variable.fileId)! : f;
      let type = String(variable?.metadata?.type ?? param?.type ?? '');
      const factory = variable?.metadata?.factory;
      if (!type && typeof factory === 'string') {
        const [a, b] = factory.split('.');
        const alias = aliases.get(origin)?.get(a);
        if (b && alias?.external) return { external: alias.external };
        const fun = b
          ? alias?.files
            ? symbol(alias.files[0], b)
            : undefined
          : symbol(origin, a);
        if (fun?.returnType)
          return typed(owners.get(fun.fileId)!, fun.returnType, method);
      }
      return typed(origin, type, method);
    }
    const imp = aliases.get(f)?.get(head);
    if (imp) {
      if (imp.external) return { external: imp.external };
      if (method && imp.files && /^\p{Lu}/u.test(method))
        return { hit: symbol(imp.files[0], method) };
      return {};
    }
    return !method && builtin.has(head) ? { external: 'builtin' } : {};
  }
  for (const f of files) {
    goRoutes(f, lookup, ids);
    for (const e of f.relationships) {
      if (
        e.resolution === 'EXTERNAL' ||
        !['CALLS', 'INSTANTIATES'].includes(e.kind)
      )
        continue;
      const ref = lookup(
        ids.get(e.sourceId)!,
        e.targetName,
        Number(e.metadata?.start),
      );
      if (ref.external) {
        e.resolution = 'EXTERNAL';
        continue;
      }
      const s = ref.hit;
      if (
        !s ||
        !(
          e.kind === 'CALLS'
            ? ['FUNCTION', 'METHOD', 'TYPE_ALIAS', 'CLASS']
            : ['CLASS', 'TYPE_ALIAS']
        ).includes(s.kind)
      )
        continue;
      e.resolution = 'RESOLVED';
      e.targetId = s.id;
      if (s.kind === 'CLASS') e.kind = 'INSTANTIATES';
    }
  }
}
