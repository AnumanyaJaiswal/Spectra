import type { Node } from 'web-tree-sitter';
import { randomUUID } from 'node:crypto';
import type { CodeParser } from '../../types/parser.interface.js';
import type {
  SourceFileInput,
  ExtractedSymbol as Sym,
  ExtractedRelationship as Edge,
} from '../../types/analysis.types.js';
import { createFileResult } from '../file-result.js';
const field = (n: Node, key: string) => n.childForFieldName(key);
const kids = (n?: Node | null) =>
  n?.namedChildren.filter((c): c is Node => !!c && c.type !== 'comment') ?? [];
const names = (n: Node) =>
  n.childrenForFieldName('name').flatMap((a) => (a ? [a.text] : []));
function range(n: Node) {
  const point = (p: { row: number; column: number }) => ({
    line: p.row + 1,
    column: p.column + 1,
  });
  return { start: point(n.startPosition), end: point(n.endPosition) };
}
function params(n: Node) {
  return kids(field(n, 'parameters')).flatMap((p) => {
    const ids = names(p);
    return (ids.length ? ids : ['']).map((name) => ({
      name,
      type: field(p, 'type')?.text ?? null,
      isRest: p.type === 'variadic_parameter_declaration',
      optional: false,
      defaultValue: null,
    }));
  });
}
export function extractGo(
  parser: CodeParser,
  file: SourceFileInput,
  tree: Node,
) {
  const { root, result: r } = createFileResult(parser, file, 'GO', range(tree));
  root.range.start = { line: 1, column: 1 };
  const pkg = kids(tree).find((c) => c.type === 'package_clause')
    ?.firstNamedChild?.text;
  root.metadata = { pkg };
  function edge(
    source: Sym,
    n: Node,
    kind: Edge['kind'],
    targetName: string,
    metadata: Record<string, unknown> = {},
    target?: Sym,
  ) {
    r.relationships.push({
      kind,
      targetName,
      sourceId: source.id,
      targetId: target?.id ?? null,
      resolution: target ? 'RESOLVED' : 'UNRESOLVED',
      metadata,
      range: range(n),
    });
  }
  function declare(
    owner: Sym,
    n: Node,
    kind: Sym['kind'],
    name: string,
    metadata: Record<string, unknown> = {},
  ) {
    const callable = kind === 'FUNCTION' || kind === 'METHOD';
    const s: Sym = {
      ...root,
      id: randomUUID(),
      parentId: owner.id,
      name,
      kind,
      metadata,
      qualifiedName:
        owner.qualifiedName +
        '.' +
        (metadata.receiver ? metadata.receiver + '.' : '') +
        name,
      range: range(n),
      isExported:
        /^\p{Lu}/u.test(name) &&
        ['FILE', 'CLASS', 'INTERFACE'].includes(owner.kind),
      parameters: callable ? params(n) : [],
      returnType: callable ? (field(n, 'result')?.text ?? null) : null,
    };
    r.symbols.push(s);
    edge(owner, n, 'CONTAINS', name, {}, s);
    if (s.isExported && owner === root)
      r.exports.push({
        name,
        exportedName: name,
        isDefault: false,
        isTypeOnly: false,
        moduleSpecifier: null,
        range: s.range,
      });
    return s;
  }
  let visited = 0,
    captured = 0;
  const stack = [{ n: tree, owner: root, block: tree, depth: 0 }];
  while (stack.length) {
    const { n, owner, block, depth } = stack.pop()!;
    if (
      ++visited > 120000 ||
      depth > 192 ||
      captured > 2000000 ||
      r.symbols.length > 10000
    ) {
      r.diagnostics.push({
        severity: 'ERROR',
        message: 'Go extraction limit reached',
      });
      break;
    }
    let inner = owner;
    const name = field(n, 'name')?.text;
    if (n.type === 'import_spec') {
      const path = field(n, 'path')?.text.slice(1, -1);
      if (path) {
        const binding = {
          importedName: '*',
          localName: name ?? path.split('/').at(-1)!,
          isTypeOnly: false,
        };
        r.imports.push({
          moduleSpecifier: path,
          bindings: [binding],
          isTypeOnly: false,
          isDynamic: false,
          range: range(n),
        });
        edge(root, n, 'IMPORTS', path, { alias: name });
      }
    } else if (n.type === 'func_literal') {
      inner = declare(
        owner,
        n,
        'FUNCTION',
        '<anonymous@' +
          (n.startPosition.row + 1) +
          ':' +
          (n.startPosition.column + 1) +
          '>',
        { start: n.startIndex },
      );
    } else if (
      name &&
      ['function_declaration', 'method_declaration', 'method_spec'].includes(
        n.type,
      )
    ) {
      const rec = kids(field(n, 'receiver'))[0];
      const receiver = rec
        ? field(rec, 'type')?.text.replace(/^\*/, '').split('[')[0]
        : undefined;
      inner = declare(
        owner,
        n,
        n.type === 'function_declaration' ? 'FUNCTION' : 'METHOD',
        name,
        { receiver, receiverName: rec ? names(rec)[0] : undefined },
      );
    } else if (name && ['type_spec', 'type_alias'].includes(n.type)) {
      const type = field(n, 'type');
      inner = declare(
        owner,
        n,
        type?.type === 'struct_type'
          ? 'CLASS'
          : type?.type === 'interface_type'
            ? 'INTERFACE'
            : 'TYPE_ALIAS',
        name,
      );
    } else if (n.type === 'field_declaration') {
      const t = field(n, 'type')?.text;
      if (t) {
        const ids = names(n);
        for (const id of ids.length
          ? ids
          : [t.replace(/^\*/, '').split('.').at(-1)!])
          declare(owner, n, 'PROPERTY', id, { type: t, embedded: !ids.length });
      }
    } else if (
      ['var_spec', 'const_spec', 'short_var_declaration'].includes(n.type)
    ) {
      const ids =
        n.type === 'short_var_declaration'
          ? kids(field(n, 'left')).map((x) => x.text)
          : names(n);
      const values = kids(field(n, 'right') ?? field(n, 'value'));
      captured += n.endIndex - n.startIndex;
      ids.forEach((id, i) => {
        if (id === '_') return;
        const v = ids.length === values.length ? values[i] : undefined;
        const expr = v?.type === 'unary_expression' ? field(v, 'operand') : v;
        declare(
          owner,
          n,
          n.type === 'const_spec' ? 'CONSTANT' : 'VARIABLE',
          id,
          {
            type:
              field(n, 'type')?.text ??
              (expr?.type === 'composite_literal'
                ? field(expr, 'type')?.text
                : undefined),
            factory:
              expr?.type === 'call_expression'
                ? field(expr, 'function')?.text
                : undefined,
            initializer: expr?.startIndex,
            from: n.endIndex,
            to: block.endIndex,
          },
        );
      });
    } else if (n.type === 'call_expression') {
      const fn = field(n, 'function');
      if (fn) {
        captured += n.endIndex - n.startIndex;
        const args = kids(field(n, 'arguments')).map((x) => x.text);
        r.calls.push({
          callerId: owner.id,
          calleeName: fn.text,
          expression: n.text,
          arguments: args,
          range: range(n),
          isOptional: false,
        });
        edge(owner, n, 'CALLS', fn.text, {
          start: n.startIndex,
          argStarts: kids(field(n, 'arguments')).map((a) => a.startIndex),
        });
      }
    } else if (n.type === 'composite_literal') {
      const type = field(n, 'type')?.text;
      if (type && /^[\w.]+$/.test(type))
        edge(owner, n, 'INSTANTIATES', type, { start: n.startIndex });
    }
    for (const child of kids(n).reverse())
      stack.push({
        n: child,
        owner: inner,
        block: n.type === 'block' ? n : block,
        depth: depth + 1,
      });
  }
  if (tree.hasError || !pkg)
    r.diagnostics.push({
      severity: 'ERROR',
      message: 'Incomplete Go syntax or missing package',
    });
  return r;
}
