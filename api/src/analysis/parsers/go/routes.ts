import type {
  FileAnalysisResult as File,
  ExtractedSymbol as Sym,
} from '../../types/analysis.types.js';
type Router = {
  framework: 'Gin' | 'Echo';
  prefix: string | null;
  middleware: string[];
};
export function goRoutes(
  f: File,
  lookup: (
    source: Sym,
    name: string,
    at: number,
  ) => { hit?: Sym; external?: string },
  ids: Map<string, Sym>,
) {
  const routers = new Map<string, Router>(),
    init = new Map<number, Sym>();
  for (const s of f.symbols)
    if (typeof s.metadata?.initializer === 'number')
      init.set(s.metadata.initializer, s);
  const closures = new Map(
    f.symbols
      .filter(
        (s) => s.kind === 'FUNCTION' && typeof s.metadata?.start === 'number',
      )
      .map((s) => [s.metadata?.start, s]),
  );
  function label(expr: string) {
    return expr.match(/^[\w.]+/)?.[0] ?? '<dynamic>';
  }
  let i = 0;
  for (const e of f.relationships) {
    if (e.kind !== 'CALLS') continue;
    const call = f.calls[i++],
      args = call.arguments,
      at = Number(e.metadata?.start),
      src = ids.get(e.sourceId)!;
    const [obj, verb, ...rest] = e.targetName.split('.');
    if (!verb || rest.length) continue;
    const ref = lookup(src, obj, at);
    const variable = init.get(at);
    if (variable && ref.external) {
      if (
        ref.external === 'github.com/gin-gonic/gin' &&
        ['New', 'Default'].includes(verb)
      )
        routers.set(variable.id, {
          framework: 'Gin',
          prefix: '',
          middleware: [],
        });
      if (
        /^github\.com\/labstack\/echo(?:\/v\d+)?$/.test(ref.external) &&
        verb === 'New'
      )
        routers.set(variable.id, {
          framework: 'Echo',
          prefix: '',
          middleware: [],
        });
      continue;
    }
    let router = ref.hit && routers.get(ref.hit.id);
    if (!router && !ref.hit) {
      const type = src.parameters
        .find((p) => p.name === obj)
        ?.type?.replace(/^\*/, '')
        .split('.');
      if (type?.length === 2) {
        const library = lookup(src, type[0], at).external;
        if (
          library === 'github.com/gin-gonic/gin' &&
          ['Engine', 'RouterGroup'].includes(type[1])
        )
          router = {
            framework: 'Gin',
            prefix: type[1] === 'Engine' ? '' : null,
            middleware: [],
          };
        if (
          library?.startsWith('github.com/labstack/echo/') &&
          ['Echo', 'Group'].includes(type[1])
        )
          router = {
            framework: 'Echo',
            prefix: type[1] === 'Echo' ? '' : null,
            middleware: [],
          };
      }
    }
    if (!router) continue;
    e.resolution = 'EXTERNAL';
    const part = args[0]?.match(/^["`]([^"`\\]*)["`]$/)?.[1];
    const path =
      part === undefined || router.prefix === null
        ? null
        : router.framework === 'Gin' && router.prefix && part
          ? router.prefix.replace(/\/$/, '') + '/' + part.replace(/^\//, '')
          : router.prefix + part;
    if (verb === 'Group' && variable) {
      routers.set(variable.id, {
        ...router,
        prefix: path,
        middleware: [...router.middleware, ...args.slice(1).map(label)],
      });
      continue;
    }
    if (
      ![
        'GET',
        'POST',
        'PUT',
        'DELETE',
        'PATCH',
        'OPTIONS',
        'HEAD',
        'Any',
        'TRACE',
        'CONNECT',
      ].includes(verb) ||
      args.length < 2
    )
      continue;
    const gin = router.framework === 'Gin';
    const handler = gin ? args.at(-1)! : args[1],
      target =
        closures.get(
          (e.metadata?.argStarts as number[])[gin ? args.length - 1 : 1],
        ) ?? lookup(src, handler, at).hit;
    (f.routes ??= []).push({
      framework: router.framework,
      path,
      method: verb.toUpperCase(),
      scope: path === null ? 'DYNAMIC' : router.prefix ? 'ROUTER' : 'APP',
      parameters: Array.from((path ?? '').matchAll(/[:*](\w+)/g), (v) => v[1]),
      handler: /^func\s*\(/.test(handler) ? '<anonymous>' : label(handler),
      handlerId:
        target && ['METHOD', 'FUNCTION'].includes(target.kind)
          ? target.id
          : null,
      controller: null,
      line: call.range.start.line,
      middleware: [
        ...router.middleware,
        ...(gin ? args.slice(1, -1) : args.slice(2)).map(label),
      ],
      decorators: [],
    });
  }
}
