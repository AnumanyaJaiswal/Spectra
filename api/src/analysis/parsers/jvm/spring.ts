// Spring Boot API routes extract karna

import type {
  ExtractedDecorator as Dec,
  FileAnalysisResult,
  RouteFact,
} from '../../types/analysis.types.js';
const verbs: Record<string, string> = {
  GetMapping: 'GET',
  PostMapping: 'POST',
  PutMapping: 'PUT',
  PatchMapping: 'PATCH',
  DeleteMapping: 'DELETE',
};
function paths(d?: Dec): (string | null)[] {
  const arg = d?.arguments.find(
    (a) => /^\s*(value|path)\s*=/.test(a) || !/^\s*\w+\s*=/.test(a),
  );
  if (!arg) return [''];
  const raw = arg.replace(/^\s*(?:value|path)\s*=\s*/, '').trim();
  const inner = /^\{.*\}$|^\[.*\]$/s.test(raw) ? raw.slice(1, -1) : raw;
  if (!/^\s*"[^"\\$]*"(?:\s*,\s*"[^"\\$]*")*\s*,?\s*$/.test(inner))
    return [null];
  return [...inner.matchAll(/"([^"]*)"/g)].map((m) => m[1]);
}
export function springRoutes(f: FileAnalysisResult) {
  const routes: RouteFact[] = [];
  const imported = new Map<string, string>();
  const web = 'org.springframework.web.bind.annotation.';
  for (const imp of f.imports) {
    const spec = imp.moduleSpecifier;
    if (
      spec.startsWith(web) ||
      spec === 'org.springframework.stereotype.Controller'
    ) {
      imported.set(imp.bindings[0]?.localName ?? '', spec);
    }
  }
  function name(d: Dec) {
    const q = imported.get(d.name) ?? d.name;
    if (q.startsWith(web) || q === 'org.springframework.stereotype.Controller')
      return q.split('.').at(-1)!;
    return imported.has('*') ? d.name : '';
  }
  const controllers = new Map(
    f.symbols
      .filter(
        (s) =>
          s.kind === 'CLASS' &&
          s.decorators.some((d) =>
            ['RestController', 'Controller'].includes(name(d)),
          ),
      )
      .map((s) => [s.id, s]),
  );
  for (const s of f.symbols) {
    const c = controllers.get(s.parentId ?? '');
    if (!c || s.kind !== 'METHOD') continue;
    const prefixes = paths(
      c.decorators.find((d) => name(d) === 'RequestMapping'),
    );
    for (const d of s.decorators) {
      const mapping = name(d);
      if (mapping !== 'RequestMapping' && !Object.hasOwn(verbs, mapping))
        continue;
      const methodArg =
        d.arguments.find((a) => /^method\s*=/.test(a)) ??
        c.decorators
          .find((a) => name(a) === 'RequestMapping')
          ?.arguments.find((a) => /^method\s*=/.test(a));
      const methods =
        mapping === 'RequestMapping'
          ? methodArg
            ? [
                ...methodArg.matchAll(
                  /\bRequestMethod\.(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS|TRACE)\b/g,
                ),
              ].map((m) => m[1])
            : ['ANY']
          : [verbs[mapping]];
      const suffixes = paths(d);
      if (!methods.length) methods.push('DYNAMIC');
      for (const prefix of prefixes)
        for (const suffix of suffixes)
          for (const method of methods) {
            if (routes.length >= 500) {
              f.diagnostics.push({
                severity: 'ERROR',
                message: 'Spring route limit reached',
              });
              return routes;
            }
            const path =
              prefix === null || suffix === null
                ? null
                : ('/' + [prefix, suffix].filter(Boolean).join('/')).replace(
                    /\/{2,}/g,
                    '/',
                  );
            routes.push({
              framework: 'Spring Boot',
              method,
              path,
              scope: path === null ? 'DYNAMIC' : 'CONTROLLER',
              parameters: [
                ...(path ?? '').matchAll(/\{([\w.-]+)(?::[^}]*)?\}/g),
              ].map((m) => m[1]),
              controller: c.name,
              handler: s.name,
              handlerId: s.id,
              line: s.range.start.line,
              middleware: [],
              decorators: s.decorators.map((a) => a.name),
            });
          }
    }
  }
  return routes;
}
