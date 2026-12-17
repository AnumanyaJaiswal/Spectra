import type {
  FileAnalysisResult as File,
  ExtractedSymbol as Sym,
  ExtractedCall,
  RouteFact,
} from '../../types/analysis.types.js';
const literal = (s?: string) => s?.match(/^"([^"\\]*)"$/)?.[1] ?? null;
export function routes(
  f: File,
  call: ExtractedCall,
  src: Sym,
  lookup: (name: string) => { hit?: Sym; external?: string },
  aliases: Map<string, string | null>,
  deps?: Map<string, string>,
) {
  const name = call.calleeName.replace(/\s/g, '');
  const [raw, handlers] = call.arguments;
  if (!handlers) return;
  const scope = String(src.metadata?.scope ?? '');
  function canonical(s: string) {
    const first = s.split('::')[0];
    const a = aliases.get(scope ? scope + '::' + first : first);
    const path = a ? a + s.slice(first.length) : s;
    const head = path.split('::')[0];
    return (deps?.get(head) ?? head) + path.slice(head.length);
  }
  function emit(
    framework: RouteFact['framework'],
    method: string,
    path: string | null,
    handler: string,
    s?: Sym,
  ) {
    const params = Array.from(
      (path ?? '').matchAll(/(?:\{\*?|<|:|\*)(\w+)/g),
      (m) => m[1],
    );
    (f.routes ??= []).push({
      framework,
      method: method.toUpperCase(),
      path,
      scope: path === null ? 'DYNAMIC' : 'ROUTER',
      parameters: params,
      handler,
      handlerId: s?.kind === 'FUNCTION' || s?.kind === 'METHOD' ? s.id : null,
      controller: null,
      line: call.range.start.line,
      middleware: [],
      decorators: [],
    });
  }
  if (name.endsWith('.route')) {
    const head = name.split('(')[0];
    const receiver = name.slice(0, -6);
    const variable = f.symbols.find(
      (s) => s.parentId === src.id && s.name === receiver,
    );
    const factory = String(variable?.metadata?.factory ?? head).split('(')[0];
    if (!/^axum::Router::(?:new|default)$/.test(canonical(factory))) return;
    const chain = handlers.replace(/\s/g, '');
    const re = /([\w:]+)\(([\w:]+)\)/gy;
    let cursor = 0;
    while (cursor < chain.length) {
      re.lastIndex = cursor;
      const match = re.exec(chain);
      if (!match) break;
      const method = cursor
        ? match[1]
        : canonical(match[1]).replace(/^axum::routing::/, '');
      if (!cursor && !canonical(match[1]).startsWith('axum::routing::')) break;
      if (!/^(get|post|put|delete|patch|head|options|trace|any)$/.test(method))
        break;
      emit('Axum', method, literal(raw), match[2], lookup(match[2]).hit);
      if (chain[re.lastIndex] !== '.') break;
      cursor = re.lastIndex + 1;
    }
  } else if (name.endsWith('.mount')) {
    const factory = canonical(name.split('(')[0]);
    if (!/^rocket::(?:build|custom|ignite)$/.test(factory)) return;
    const list = handlers.match(/^(?:rocket::)?routes!\s*\[([\s\S]*)\]$/)?.[1];
    if (!list) return;
    for (const h of list
      .split(',')
      .map((x) => x.trim())
      .filter(Boolean)) {
      const s = lookup(h).hit;
      if (!s) continue;
      for (const d of s.decorators) {
        const verb = d.name.split('::').at(-1)!;
        if (!/^(get|post|put|delete|patch|head|options)$/.test(verb)) continue;
        const prefix = literal(raw),
          part = literal(d.arguments[0]);
        emit(
          'Rocket',
          verb,
          prefix === null || part === null
            ? null
            : prefix.replace(/\/$/, '') + '/' + part.replace(/^\//, ''),
          h,
          s,
        );
      }
    }
  }
}
