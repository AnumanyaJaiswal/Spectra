import type {
  FileAnalysisResult as File,
  ExtractedSymbol as Sym,
  RouteFact,
} from '../../types/analysis.types.js';

function arg(args: string[], key: string, index = -1) {
  const kw = args.find(
    (x) => x.split('=')[0].trim() === key && x.includes('='),
  );
  return kw ? kw.slice(kw.indexOf('=') + 1).trim() : args[index];
}
function literal(x?: string): string | null {
  return (
    x?.match(/^r(['"])([^'"]*)\1$/)?.[2] ??
    x?.match(/^(['"])([^'"\\]*)\1$/)?.[2] ??
    null
  );
}
function prefix(args: string[], key: string) {
  const raw = arg(args, key);
  return raw === undefined ? '' : literal(raw);
}
function join(a: string | null, b: string | null) {
  if (a === null || b === null) return null;
  return a && b ? a.replace(/\/$/, '') + '/' + b.replace(/^\//, '') : a || b;
}
function methods(raw: string | undefined) {
  if (raw === undefined) return ['GET'];
  if (!raw.startsWith('[') || !raw.endsWith(']')) return ['UNKNOWN'];
  const verbs = raw
    .slice(1, -1)
    .split(',')
    .map((x) => x.trim());
  if (verbs.at(-1) === '') verbs.pop();
  if (!verbs.length || verbs.some((x) => !/^['"][A-Za-z]+['"]$/.test(x)))
    return ['UNKNOWN'];
  return [...new Set(verbs.map((x) => x.slice(1, -1).toUpperCase()))];
}
type App = {
  framework: 'FastAPI' | 'Flask';
  router: boolean;
  base: string | null;
};
type Mount = { parent: string; base: string | null };
export function pythonRoutes(
  files: File[],
  lookup: (f: File, n: string) => Sym | null | undefined,
  find: (f: File, n: string) => Sym | undefined,
) {
  const apps = new Map<string, App>(),
    mounts = new Map<string, Mount[]>(),
    imports = new Map<File, Map<string, string>>();
  function canonical(f: File, name: string) {
    const [first, ...tail] = name.split('.');
    return [imports.get(f)?.get(first) ?? '', ...tail].join('.');
  }
  for (const f of files) {
    const aliases = new Map<string, string>();
    imports.set(f, aliases);
    const root = f.symbols[0].id;
    for (const e of f.relationships) {
      if (
        e.kind !== 'IMPORTS' ||
        e.metadata?.scope !== root ||
        e.resolution === 'RESOLVED'
      )
        continue;
      const { localName, importedName } = e.metadata as Record<string, string>;
      if (localName === '*') continue;
      const full =
        importedName === '*'
          ? e.targetName.startsWith(localName + '.')
            ? localName
            : e.targetName
          : e.targetName + '.' + importedName;
      aliases.set(localName, aliases.has(localName) ? '' : full);
    }
    for (const s of f.symbols) if (s.parentId === root) aliases.delete(s.name);
    const byLine = new Map(
      f.calls.map((c) => [
        c.range.start.line + ':' + c.calleeName,
        c.arguments,
      ]),
    );
    for (const s of f.symbols) {
      if (s.parentId !== root || typeof s.metadata?.factory !== 'string')
        continue;
      const factory = canonical(f, s.metadata.factory);
      if (
        ![
          'fastapi.FastAPI',
          'fastapi.APIRouter',
          'flask.Flask',
          'flask.Blueprint',
        ].includes(factory)
      )
        continue;
      const args =
        byLine.get(s.range.start.line + ':' + s.metadata.factory) ?? [];
      const flask = factory.startsWith('flask.');
      const router = /Router$|Blueprint$/.test(factory);
      apps.set(s.id, {
        framework: flask ? 'Flask' : 'FastAPI',
        router,
        base: router ? prefix(args, flask ? 'url_prefix' : 'prefix') : '',
      });
    }
  }
  function mount(id: string, parent: string, base: string | null) {
    const all = mounts.get(id) ?? [];
    all.push({ parent, base });
    mounts.set(id, all);
  }
  let count = 0;
  for (const f of files) {
    const root = f.symbols[0].id;
    const patterns = new Set(
      f.relationships
        .filter((e) => e.metadata?.urlPattern)
        .map((e) => e.range!.start.line + ':' + e.range!.start.column),
    );
    for (const c of f.calls) {
      if (c.callerId !== root) continue;
      const args = c.arguments,
        line = c.range.start.line;
      const registration = c.calleeName.match(
        /^([\w.]+)\.(include_router|register_blueprint)$/,
      );
      if (registration) {
        const flask = registration[2] === 'register_blueprint';
        const parent = lookup(f, registration[1]),
          child = lookup(f, arg(args, flask ? 'blueprint' : 'router', 0) ?? '');
        if (!parent || !child) continue;
        const app = apps.get(child.id);
        if (
          !app?.router ||
          app.framework !== apps.get(parent.id)?.framework ||
          flask !== (app.framework === 'Flask')
        )
          continue;
        mount(
          child.id,
          parent.id,
          flask
            ? arg(args, 'url_prefix') === undefined
              ? app.base
              : prefix(args, 'url_prefix')
            : join(prefix(args, 'prefix'), app.base),
        );
      }
      if (
        !patterns.has(line + ':' + c.range.start.column) ||
        !/^django\.urls\.(path|re_path)$/.test(canonical(f, c.calleeName))
      )
        continue;
      const path = literal(arg(args, 'route', 0)),
        view = arg(args, 'view', 1) ?? '';
      const inc = view.match(/^([\w.]+)\((['"][\w.]+['"])\)$/);
      if (inc && canonical(f, inc[1]) === 'django.urls.include') {
        const target = find(f, literal(inc[2])!);
        if (target) mount(target.id, root, path);
      }
    }
  }
  // Expand each registration independently. Bound cyclic or high fan-out graphs.
  function expand(
    id: string,
    base: string | null,
    emit: (value: string | null) => void,
  ) {
    const pending = [{ id, base, seen: new Set<string>() }];
    let work = 0;
    while (pending.length) {
      const item = pending.pop()!;
      if (item.seen.has(item.id) || item.seen.size >= 16) {
        emit(null);
        continue;
      }
      const parents = mounts.get(item.id);
      if (!parents) {
        emit(item.base);
        continue;
      }
      const seen = new Set(item.seen).add(item.id);
      for (const m of parents) {
        if (++work > 256) {
          emit(null);
          return;
        }
        pending.push({ id: m.parent, base: join(m.base, item.base), seen });
      }
    }
  }
  for (const f of files) {
    const root = f.symbols[0].id;
    function emit(
      framework: RouteFact['framework'],
      method: string,
      path: string | null,
      handler: string,
      target: Sym | null | undefined,
      line: number,
      scope: RouteFact['scope'],
      decorators: string[],
    ) {
      if (++count > 10000) throw new Error('Python route limit exceeded');
      const parameters = [
        ...new Set(
          Array.from(
            (path ?? '').matchAll(
              /(?:<(?:(?:\w+):)?|\{|\(\?P<)(\w+)(?=[:>}])/g,
            ),
            (m) => m[1],
          ),
        ),
      ];
      (f.routes ??= []).push({
        framework,
        method,
        path,
        parameters,
        handler,
        handlerId: target?.id ?? null,
        line,
        scope: path === null ? 'DYNAMIC' : scope,
        controller: null,
        middleware: [],
        decorators,
      });
    }
    for (const s of f.symbols) {
      if (s.kind !== 'FUNCTION' || s.parentId !== root) continue;
      for (const dec of s.decorators) {
        const match = dec.name.match(
          /^([\w.]+)\.(get|post|put|patch|delete|head|options|trace|route|api_route)$/,
        );
        if (!match) continue;
        const owner = lookup(f, match[1]);
        if (!owner) continue;
        const app = apps.get(owner.id);
        if (!app || (app.framework === 'Flask' && match[2] === 'api_route'))
          continue;
        const path = literal(
          arg(dec.arguments, app.framework === 'Flask' ? 'rule' : 'path', 0),
        );
        const verbs = match[2].endsWith('route')
          ? methods(arg(dec.arguments, 'methods'))
          : [match[2].toUpperCase()];
        expand(owner.id, mounts.has(owner.id) ? '' : app.base, (base) => {
          for (const verb of verbs)
            emit(
              app.framework,
              verb,
              join(base, path),
              s.name,
              s,
              dec.range.start.line,
              app.router ? 'ROUTER' : 'APP',
              [dec.name],
            );
        });
      }
    }
    const calls = new Map(
      f.calls.map((c) => [c.range.start.line + ':' + c.range.start.column, c]),
    );
    for (const e of f.relationships) {
      if (
        !e.metadata?.urlPattern ||
        e.sourceId !== root ||
        !/^django\.urls\.(path|re_path)$/.test(canonical(f, e.targetName))
      )
        continue;
      const line = e.range!.start.line;
      const args =
        calls.get(line + ':' + e.range!.start.column)?.arguments ?? [];
      const view = arg(args, 'view', 1) ?? '';
      if (canonical(f, view.split('(')[0]) === 'django.urls.include') continue;
      const handler = view.replace(/\.as_view\(\)$/, '');
      const target = lookup(f, handler);
      const path = literal(arg(args, 'route', 0));
      expand(root, '', (base) =>
        emit(
          'Django',
          'ANY',
          base === null || path === null
            ? null
            : base + (base ? path.replace(/^\^/, '') : path),
          handler,
          target,
          line,
          'APP',
          [e.targetName],
        ),
      );
    }
  }
}
