import type { Node } from 'web-tree-sitter';
import { randomUUID } from 'node:crypto';
import type { CodeParser } from '../../types/parser.interface.js';
import type {
  SourceFileInput,
  ExtractedSymbol as Sym,
  ExtractedRelationship as Edge,
} from '../../types/analysis.types.js';
import { createFileResult } from '../file-result.js';
const field = (n: Node, k: string) => n.childForFieldName(k);
const kids = (n?: Node | null) =>
  n?.namedChildren.filter(
    (v): v is Node => !!v && !v.type.endsWith('comment'),
  ) ?? [];
const join = (a: string, b: string) => (a ? a + '::' + b : b);
function range(n: Node) {
  const point = (p: { row: number; column: number }) => ({
    line: p.row + 1,
    column: p.column + 1,
  });
  return { start: point(n.startPosition), end: point(n.endPosition) };
}
const kinds = new Map<string, Sym['kind']>([
  ['struct_item', 'CLASS'],
  ['enum_item', 'ENUM'],
  ['enum_variant', 'CONSTANT'],
  ['trait_item', 'INTERFACE'],
  ['field_declaration', 'PROPERTY'],
  ['type_item', 'TYPE_ALIAS'],
  ['const_item', 'CONSTANT'],
  ['static_item', 'VARIABLE'],
  ['function_item', 'FUNCTION'],
  ['function_signature_item', 'METHOD'],
  ['mod_item', 'NAMESPACE'],
  ['macro_definition', 'FUNCTION'],
]);
export function extractRust(
  parser: CodeParser,
  file: SourceFileInput,
  tree: Node,
) {
  const { root, result: r } = createFileResult(
    parser,
    file,
    'RUST',
    range(tree),
  );
  root.range.start = { line: 1, column: 1 };
  function edge(
    s: Sym,
    n: Node,
    kind: Edge['kind'],
    name: string,
    metadata: Record<string, unknown>,
    target?: Sym,
  ) {
    r.relationships.push({
      sourceId: s.id,
      targetName: name,
      targetId: target?.id ?? null,
      resolution: target ? 'RESOLVED' : 'UNRESOLVED',
      kind,
      range: range(n),
      metadata,
    });
  }
  function use(n: Node, owner: Sym, scope: string, prefix = '', depth = 0) {
    if (depth > 64) return;
    if (n.type === 'scoped_use_list') {
      const list = field(n, 'list');
      if (list)
        use(
          list,
          owner,
          scope,
          join(prefix, field(n, 'path')?.text ?? ''),
          depth + 1,
        );
      return;
    }
    if (n.type === 'use_list') {
      for (const child of kids(n)) use(child, owner, scope, prefix, depth + 1);
      return;
    }
    const path =
      n.type === 'use_as_clause' ? (field(n, 'path')?.text ?? n.text) : n.text;
    const full = path === 'self' ? prefix : join(prefix, path);
    const alias = field(n, 'alias')?.text ?? full.split('::').at(-1)!;
    r.imports.push({
      moduleSpecifier: full,
      bindings: [{ localName: alias, importedName: full, isTypeOnly: false }],
      range: range(n),
      isTypeOnly: false,
      isDynamic: false,
    });
    let declaration: Node | null = n;
    while (declaration && declaration.type !== 'use_declaration')
      declaration = declaration.parent;
    edge(owner, n, 'IMPORTS', full, {
      scope,
      alias,
      reexport: kids(declaration).some((c) => c.type === 'visibility_modifier'),
    });
  }
  let visited = 0,
    bytes = 0;
  const stack = [
    { n: tree, owner: root, scope: '', impl: '', depth: 0, block: tree },
  ];
  while (stack.length) {
    const { n, owner, scope, impl, depth, block } = stack.pop()!;
    if (
      ++visited > 120000 ||
      depth > 160 ||
      bytes > 2000000 ||
      r.symbols.length > 10000
    ) {
      r.diagnostics.push({
        severity: 'ERROR',
        message: 'Rust extraction limit reached',
      });
      break;
    }
    let next = owner,
      sub = scope,
      cls = impl;
    const name = field(n, 'name')?.text;
    const kind = kinds.get(n.type);
    if (
      n.type === 'extern_crate_declaration' &&
      name &&
      n.previousNamedSibling?.type === 'attribute_item' &&
      /^#\[macro_use\]$/.test(n.previousNamedSibling.text)
    ) {
      edge(owner, n, 'IMPORTS', name, { scope, macroUse: true });
    } else if (n.type === 'use_declaration') {
      const arg = field(n, 'argument');
      if (arg) use(arg, owner, scope);
    } else if (n.type === 'impl_item') {
      cls = field(n, 'type')?.text.split('<')[0] ?? '';
      const trait = field(n, 'trait')?.text;
      if (trait)
        edge(owner, n, 'IMPLEMENTS', trait.split('<')[0], { scope, impl: cls });
    } else if (n.type === 'mod_item' && !field(n, 'body') && name) {
      edge(owner, n, 'IMPORTS', name, { scope, module: true });
    } else if ((kind && name) || n.type === 'let_declaration') {
      const id = name ?? field(n, 'pattern')?.text;
      if (id && id.length < 512) {
        const method = !!impl && kind === 'FUNCTION';
        const key = join(scope, join(impl, id));
        const decorators: Sym['decorators'] = [];
        for (
          let prev = n.previousNamedSibling;
          prev?.type === 'attribute_item';
          prev = prev.previousNamedSibling
        ) {
          const attr = prev.firstNamedChild;
          if (attr)
            decorators.push({
              name: attr.firstNamedChild?.text ?? '',
              arguments: kids(field(attr, 'arguments')).map((v) => v.text),
              range: range(prev),
            });
        }
        const value = field(n, 'value');
        const s: Sym = {
          ...root,
          id: randomUUID(),
          parentId: owner.id,
          name: id,
          qualifiedName: file.path + '.' + key,
          kind: method ? 'METHOD' : (kind ?? 'VARIABLE'),
          range: range(n),
          decorators,
          isAsync: kids(n).some(
            (c) => c.type === 'function_modifiers' && c.text.includes('async'),
          ),
          isExported: kids(n).some((c) => c.type === 'visibility_modifier'),
          returnType: field(n, 'return_type')?.text ?? null,
          parameters: kids(field(n, 'parameters')).map((p) => ({
            name:
              field(p, 'pattern')?.text ??
              (p.type === 'self_parameter' ? 'self' : p.text),
            type:
              field(p, 'type')?.text ??
              (p.type === 'self_parameter' ? impl : null),
            optional: false,
            isRest: false,
            defaultValue: null,
          })),
          metadata: {
            key,
            macro:
              n.type === 'macro_definition' ||
              decorators.some((d) => d.name === 'proc_macro'),
            scope,
            impl,
            local: n.type === 'let_declaration',
            type:
              field(n, 'type')?.text ??
              (value?.type === 'struct_expression'
                ? field(value, 'name')?.text
                : undefined),
            factory:
              value?.type === 'call_expression'
                ? field(value, 'function')?.text
                : undefined,
            from: n.endIndex,
            to: block.endIndex,
          },
        };
        r.symbols.push(s);
        edge(owner, n, 'CONTAINS', id, {}, s);
        if (s.isExported)
          r.exports.push({
            name: id,
            exportedName: id,
            isDefault: false,
            isTypeOnly: false,
            moduleSpecifier: null,
            range: s.range,
          });
        if (n.type !== 'let_declaration') next = s;
        if (
          ['mod_item', 'trait_item', 'enum_item', 'struct_item'].includes(
            n.type,
          )
        ) {
          sub = key;
          cls = '';
        }
      }
    } else if (
      ['call_expression', 'macro_invocation', 'struct_expression'].includes(
        n.type,
      )
    ) {
      bytes += n.endIndex - n.startIndex;
      const fn = field(n, 'function') ?? field(n, 'macro') ?? field(n, 'name');
      if (fn) {
        const macro = n.type === 'macro_invocation';
        const target = fn.text + (macro ? '!' : '');
        const args = kids(field(n, 'arguments')).map((a) =>
          file.content.slice(a.startIndex, a.endIndex),
        );
        if (n.type !== 'struct_expression')
          r.calls.push({
            callerId: owner.id,
            calleeName: target,
            expression: file.content.slice(n.startIndex, n.endIndex),
            arguments: args,
            range: range(n),
            isOptional: false,
          });
        edge(
          owner,
          n,
          n.type === 'struct_expression' ? 'INSTANTIATES' : 'CALLS',
          target,
          { scope, impl, at: n.startIndex },
        );
      }
    }
    for (const child of kids(n).reverse())
      stack.push({
        n: child,
        owner: next,
        scope: sub,
        impl: cls,
        depth: depth + 1,
        block: n.type === 'block' ? n : block,
      });
  }
  return r;
}
