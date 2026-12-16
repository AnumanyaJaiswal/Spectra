// nikale gaye relationships ko repository ke symbols/headers se match karke RESOLVED ya standard library ke liye EXTERNAL mark karta hai.

import { posix } from 'node:path';
import type {
  FileAnalysisResult as File,
  ExtractedSymbol as Sym,
  ExtractedRelationship as Edge,
  SourceRange,
} from '../../types/analysis.types.js';
const key = (s: Sym) => String(s.metadata?.key ?? '');
const qualify = (a: string, b: string) => (a ? a + '::' + b : b);
function scopes(path: string) {
  const parts = path ? path.split('::') : [];
  const out = [path];
  while (parts.length) {
    parts.pop();
    out.push(parts.join('::'));
  }
  return out;
}
function clean(t: string) {
  return t
    .replace(/\b(const|volatile|class|struct|typename)\s+/g, '')
    .replace(/[&*]/g, '')
    .replace(/<[^<>]*>/g, '')
    .trim();
}
function connect(e: Edge, s: Sym) {
  e.targetId = s.id;
  e.resolution = 'RESOLVED';
}
const cHeaders: Record<string, string> = {
  stdio:
    'printf fprintf sprintf snprintf vsnprintf vfprintf vprintf vsprintf scanf fscanf puts putchar getchar fgets fputs fopen fclose fread fwrite fflush perror fseek ftell rewind remove rename',
  stdlib:
    'malloc calloc realloc free exit abort atoi atol atof strtol strtod rand srand qsort bsearch abs getenv',
  string:
    'memcpy memmove memset memcmp strlen strcmp strncmp strcpy strncpy strcat strchr strstr strtok',
  math: 'sqrt pow sin cos tan floor ceil round fabs log exp fmod',
  assert: 'assert',
  stdarg: 'va_copy va_arg va_start va_end',
  ctype:
    'isprint ispunct isalnum isxdigit iscntrl isupper islower isgraph isdigit isalpha isspace tolower toupper',
  time: 'time clock difftime',
};
const standardHeaders = new Set(
  'new cstdarg climits cerrno cfloat cinttypes cassert cstddef cstdint cstdlib cstdio cstring cmath csignal cwchar ctime typeinfo exception system_error any variant numbers bitset shared_mutex condition_variable future chrono execution forward_list ratio valarray complex locale ios iosfwd streambuf tuple typeindex android/log.h sys/types.h unistd.h sys/stat.h sys/socket.h pthread.h dirent.h fcntl.h arpa/inet.h netinet/in.h stdio.h stdlib.h string.h math.h assert.h time.h ctype.h stdint.h stddef.h stdbool.h stdarg.h limits.h float.h errno.h signal.h inttypes.h wchar.h locale.h setjmp.h complex.h fenv.h stdatomic.h threads.h cstdio cstdlib cstring cmath cassert ctime cctype cstdint cstddef iostream fstream sstream ostream istream vector string string_view array map set unordered_map unordered_set queue stack deque list algorithm numeric memory utility functional tuple optional variant span thread mutex chrono exception stdexcept limits type_traits iterator random regex filesystem format ranges concepts bit charconv initializer_list'.split(
    ' ',
  ),
);
function literalType(v: string) {
  if (/^[-+]?\d+$/.test(v)) return 'int';
  if (/^[-+]?\d+\.\d+[fF]$/.test(v)) return 'float';
  if (/^[-+]?\d+\.\d+$/.test(v)) return 'double';
  if (/^(true|false)$/.test(v)) return 'bool';
  if (/^'.'$/.test(v)) return 'char';
}
export function resolveNative(files: File[]) {
  const byPath = new Map(files.map((f) => [f.path, f]));
  const ids = new Map<string, Sym>(),
    index = new Map<string, Sym[]>(),
    includes = new Map<string, File[]>(),
    headers = new Map<string, Set<string>>();
  for (const f of files) {
    for (const s of f.symbols) {
      ids.set(s.id, s);
      if (!key(s)) continue;
      const group = index.get(key(s)) ?? [];
      group.push(s);
      index.set(key(s), group);
    }
    const deps: File[] = [],
      external = new Set<string>();
    includes.set(f.fileId, deps);
    headers.set(f.fileId, external);
    for (const e of f.relationships) {
      if (e.kind !== 'IMPORTS' || e.metadata?.dynamic) continue;
      const name = e.targetName;
      const rel = posix.join(posix.dirname(f.path), name);
      let target = e.metadata?.system ? undefined : byPath.get(rel);
      target ??= byPath.get(name);
      if (!target && !name.startsWith('.')) {
        const matches = files.filter((h) => h.path.endsWith('/' + name));
        if (matches.length > 1) continue;
        target = matches[0];
      }
      if (target) {
        connect(e, target.symbols[0]);
        deps.push(target);
      } else if (
        standardHeaders.has(name) &&
        (e.metadata?.system || external.has(name))
      ) {
        e.resolution = 'EXTERNAL';
        external.add(name);
      }
    }
  }
  // A qualified out-of-line definition can belong to a namespace, not a class.
  for (const s of ids.values())
    if (s.kind === 'METHOD') {
      const prefix = key(s).split('::').slice(0, -1).join('::');
      const owners = index.get(prefix) ?? [];
      if (
        owners.some((o) => o.kind === 'NAMESPACE') &&
        !owners.some((o) => o.kind === 'CLASS')
      )
        s.kind = 'FUNCTION';
    }
  for (const f of files) {
    const visible = new Set<string>(),
      standard = new Set<string>(),
      pending = [f];
    while (pending.length) {
      const current = pending.pop()!;
      if (visible.has(current.fileId)) continue;
      visible.add(current.fileId);
      for (const h of headers.get(current.fileId)!) standard.add(h);
      pending.push(...includes.get(current.fileId)!);
    }
    const uses = f.symbols[0].metadata?.uses as string[];
    function candidates(name: string) {
      return (index.get(name) ?? []).filter((s) => visible.has(s.fileId));
    }
    function paths(scope: string, name: string) {
      if (name.startsWith('::')) return [name.slice(2)];
      return scopes(scope).map((p) => qualify(p, name));
    }
    function imported(name: string) {
      return [
        ...new Set(
          uses.flatMap((u) =>
            u.startsWith('namespace ')
              ? [qualify(u.slice(10), name)]
              : u.endsWith('::' + name)
                ? [u]
                : [],
          ),
        ),
      ];
    }
    function classOf(scope: string, type: string, depth = 0): Sym | undefined {
      if (depth > 8 || !type) return;
      const name = clean(type);
      if (!name) return;
      for (const k of [...paths(scope, name), ...imported(name)]) {
        const group = candidates(k);
        const classes = group.filter((s) => s.kind === 'CLASS');
        if (classes.length)
          return classes.length === 1 ? classes[0] : undefined;
        const aliases = group.filter((s) => s.kind === 'TYPE_ALIAS');
        if (aliases.length === 1)
          return classOf(
            scope,
            String(aliases[0].metadata?.type ?? ''),
            depth + 1,
          );
      }
    }
    const bases = new Map<string, Sym[]>();
    function parents(c: Sym) {
      if (!bases.has(c.id)) {
        const file = files.find((v) => v.fileId === c.fileId)!;
        const list: Sym[] = [];
        for (const e of file.relationships)
          if (e.kind === 'EXTENDS' && e.sourceId === c.id) {
            const base = classOf(key(c), e.targetName);
            if (base) list.push(base);
          }
        bases.set(c.id, list);
      }
      return bases.get(c.id)!;
    }
    function members(c: Sym, name: string, seen = new Set<string>()): Sym[] {
      if (seen.has(c.id) || seen.size >= 32) return [];
      seen.add(c.id);
      const direct = candidates(qualify(key(c), name));
      if (direct.length) return direct;
      return parents(c).flatMap((b) => members(b, name, seen));
    }
    function select(group: Sym[], args: string[], receiverConst?: boolean) {
      const functions = group.filter((s) =>
        ['METHOD', 'FUNCTION', 'CONSTRUCTOR'].includes(s.kind),
      );
      let valid = functions.filter(
        (s) =>
          args.length >=
            s.parameters.filter((p) => !p.optional && !p.isRest).length &&
          (s.metadata?.variadic || args.length <= s.parameters.length),
      );
      if (
        receiverConst !== undefined &&
        valid.some((s) => s.kind === 'METHOD')
      ) {
        const exact = valid.filter(
          (s) => s.metadata?.constMethod === receiverConst,
        );
        if (exact.length) valid = exact;
      }
      const signature = (s: Sym) =>
        s.parameters.map((p) => p.type).join(',') +
        '|' +
        String(s.metadata?.variadic) +
        '|' +
        String(s.metadata?.constMethod) +
        '|' +
        String(s.metadata?.pointers);
      let choices = valid;
      if (new Set(valid.map(signature)).size > 1) {
        choices = valid.filter(
          (s) =>
            args.length === s.parameters.length &&
            args.every(
              (a, i) =>
                literalType(a) && literalType(a) === s.parameters[i].type,
            ),
        );
      }
      if (!choices.length || new Set(choices.map(signature)).size !== 1) return;
      const first = choices[0];
      const defs = (index.get(key(first)) ?? []).filter(
        (s) =>
          s.metadata?.definition &&
          signature(s) === signature(first) &&
          s.kind === first.kind &&
          (visible.has(s.fileId) ||
            (!s.metadata?.internal && !first.metadata?.internal)),
      );
      const local = defs.filter((s) => visible.has(s.fileId));
      if (local.length) return local.length === 1 ? local[0] : undefined;
      if (defs.length) return defs.length === 1 ? defs[0] : undefined;
      if (choices.length === 1) return first;
    }
    for (const e of f.relationships) {
      if (!['EXTENDS', 'CALLS', 'INSTANTIATES'].includes(e.kind)) continue;
      const src = ids.get(e.sourceId)!;
      const scope = key(src).split('::').slice(0, -1).join('::');
      const name = e.targetName.replace(/<[^<>]*>/g, '').replace(/\s+/g, '');
      const args = (e.metadata?.args ?? []) as string[];
      if (e.kind === 'EXTENDS') {
        const parent = classOf(scope, name);
        if (parent) connect(e, parent);
        else if (name.startsWith('std::')) e.resolution = 'EXTERNAL';
        continue;
      }
      function variableType(id: string) {
        const locals = candidates(qualify(key(src), id)).filter((s) => {
          if (s.parentId !== src.id || s.kind !== 'VARIABLE') return false;
          const b = s.metadata?.block as SourceRange | undefined;
          const pos = (p: SourceRange['start']) => p.line * 1000000 + p.column;
          const at = pos(e.range!.start);
          return pos(s.range.start) <= at && (!b || at < pos(b.end));
        });
        if (locals.length) return String(locals.at(-1)?.metadata?.type ?? '');
        const param = src.parameters.find((p) => p.name === id);
        if (param) return param.type ?? '';
        for (const k of paths(scope, id)) {
          const values = candidates(k).filter((s) =>
            ['VARIABLE', 'PROPERTY'].includes(s.kind),
          );
          if (values.length)
            return values.length === 1
              ? String(values[0].metadata?.type ?? '')
              : '';
        }
      }
      if (e.kind === 'CALLS' && /^\w+$/.test(name)) {
        const macros = candidates(name).filter(
          (s) =>
            s.metadata?.macro &&
            (s.fileId !== f.fileId || s.range.start.line < e.range!.start.line),
        );
        if (macros.length) {
          if (macros.length === 1 && macros[0].metadata?.callable)
            connect(e, macros[0]);
          continue;
        }
      }
      const member = name.match(
        /^(?:this->)?([A-Za-z_]\w*)(?:\.|->)([A-Za-z_]\w*)$/,
      );
      let group: Sym[] = [];
      let receiverConst: boolean | undefined;
      if (member) {
        const type = member[1] === 'this' ? scope : variableType(member[1]);
        if (!type) continue;
        const cls = classOf(scope, type);
        if (!cls) {
          if (clean(type).startsWith('std::')) e.resolution = 'EXTERNAL';
          continue;
        }
        receiverConst =
          member[1] === 'this'
            ? src.metadata?.constMethod === true
            : type.startsWith('const ');
        group = members(cls, member[2]);
      } else {
        if (!/^(?:::)?[a-zA-Z_]\w*(?:::[a-zA-Z_]\w*)*$/.test(name)) continue;
        if (e.kind === 'CALLS' && variableType(name) !== undefined) continue;
        for (const path of paths(scope, name)) {
          group = candidates(path);
          if (group.length) break;
          if (scope && path === qualify(scope, name)) {
            const cls = classOf('', scope);
            if (cls) group = members(cls, name);
            if (group.length) break;
          }
        }
        if (!group.length) {
          const hits = imported(name)
            .map(candidates)
            .filter((g) => g.length);
          if (hits.length > 1) continue;
          group = hits[0] ?? [];
        }
        const cls = classOf(scope, name);
        if (
          cls &&
          (e.kind === 'INSTANTIATES' ||
            !group.some((s) => s.kind === 'FUNCTION'))
        ) {
          e.kind = 'INSTANTIATES';
          const ctors = candidates(qualify(key(cls), cls.name)).filter(
            (s) => s.kind === 'CONSTRUCTOR',
          );
          const ctor = select(ctors, args);
          if (ctor || !ctors.length) connect(e, ctor ?? cls);
          continue;
        }
        if (!group.length) {
          if (
            name.startsWith('std::') ||
            Object.entries(cHeaders).some(
              ([h, funcs]) =>
                (standard.has(h + '.h') || standard.has('c' + h)) &&
                funcs.split(' ').includes(name),
            )
          )
            e.resolution = 'EXTERNAL';
          continue;
        }
      }
      if (!member && !name.includes('::') && src.kind === 'METHOD')
        receiverConst = src.metadata?.constMethod === true;
      const target = select(group, args, receiverConst);
      if (target) connect(e, target);
    }
  }
}
