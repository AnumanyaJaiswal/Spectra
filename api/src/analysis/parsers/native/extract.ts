// syntax tree se functions, classes, imports, calls aur inheritance nikaalta hai. Call ka target abhi na pata ho toh UNRESOLVED rakhta hai.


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
const children = (n?: Node | null) =>
  n?.namedChildren.filter((v): v is Node => !!v && v.type !== 'comment') ?? [];
function range(n: Node) {
  const point = (p: { row: number; column: number }) => ({
    line: p.row + 1,
    column: p.column + 1,
  });
  return { start: point(n.startPosition), end: point(n.endPosition) };
}
function declarator(n: Node | null) {
  let fn: Node | undefined,
    indirect = false;
  for (let i = 0; n && i < 64; i++) {
    if (n.type === 'function_declarator') fn = n;
    if (n.type === 'parenthesized_declarator' && fn) indirect = true;
    const next: Node | null =
      field(n, 'declarator') ??
      (['reference_declarator', 'parenthesized_declarator'].includes(n.type)
        ? n.firstNamedChild
        : null);
    if (!next) break;
    n = next;
  }
  return { name: n?.text ?? '', fn: indirect ? undefined : fn };
}
function typed(n: Node, type: string | null) {
  if (!type) return null;
  return (
    (children(n).some((v) => v.type === 'type_qualifier' && v.text === 'const')
      ? 'const '
      : '') + type
  );
}
function parameters(fn: Node) {
  return children(field(fn, 'parameters'))
    .filter((p) => p.text !== 'void' && p.type !== 'comment')
    .map((p) => ({
      name: declarator(field(p, 'declarator')).name,
      type: typed(p, field(p, 'type')?.text ?? null),
      optional: !!field(p, 'default_value'),
      defaultValue: field(p, 'default_value')?.text ?? null,
      isRest: p.text.includes('...'),
    }));
}
export function extractNative(
  parser: CodeParser,
  file: SourceFileInput,
  language: 'C' | 'CPP',
  tree: Node,
) {
  const { root, result: r } = createFileResult(
    parser,
    file,
    language,
    range(tree),
  );
  // Recover call text from the unmodified file, including original va_arg types.
  const offsets = [0];
  for (let i = 0; i < file.content.length; i++)
    if (file.content[i] === '\n') offsets.push(i + 1);
  function original(n: Node) {
    const start = n.startPosition,
      end = n.endPosition;
    return file.content.slice(
      offsets[start.row] + start.column,
      offsets[end.row] + end.column,
    );
  }
  root.range.start = { line: 1, column: 1 };
  const uses: string[] = [];
  root.metadata = { uses };
  function edge(
    owner: Sym,
    kind: Edge['kind'],
    targetName: string,
    n: Node,
    metadata: Record<string, unknown> = {},
    target?: Sym,
  ) {
    r.relationships.push({
      sourceId: owner.id,
      kind,
      targetName,
      metadata,
      targetId: target?.id ?? null,
      resolution: target ? 'RESOLVED' : 'UNRESOLVED',
      range: range(n),
    });
  }
  function symbol(
    owner: Sym,
    n: Node,
    kind: Sym['kind'],
    name: string,
    type: string | null = null,
    fn?: Node,
  ) {
    const scope = String(owner.metadata?.key ?? '');
    const key = (scope ? scope + '::' : '') + name;
    const local =
      owner.kind === 'FUNCTION' ||
      owner.kind === 'METHOD' ||
      owner.kind === 'CONSTRUCTOR';
    const isStatic = children(n).some(
      (v) => v.type === 'storage_class_specifier' && v.text === 'static',
    );
    const s: Sym = {
      ...root,
      id: randomUUID(),
      parentId: owner.id,
      kind,
      name: name.split('::').at(-1)!,
      qualifiedName: file.path + '.' + key,
      range: range(n),
      isStatic,
      isExported: !local && !isStatic,
      returnType: fn ? type : null,
      parameters: fn ? parameters(fn) : [],
      metadata: {
        key,
        type: typed(n, type),
        constMethod:
          !!fn &&
          children(fn).some(
            (v) => v.type === 'type_qualifier' && v.text === 'const',
          ),
        pointers: fn
          ? children(field(fn, 'parameters'))
              .map(
                (p) => field(p, 'declarator')?.text.match(/^[*&]+/)?.[0] ?? '',
              )
              .join(',')
          : undefined,
        definition: !!field(n, 'body'),
        variadic: !!fn && field(fn, 'parameters')?.text.includes('...'),
        internal:
          owner.metadata?.internal === true ||
          name.startsWith('@') ||
          (isStatic && ['FILE', 'NAMESPACE'].includes(owner.kind)),
      },
    };
    r.symbols.push(s);
    edge(owner, 'CONTAINS', s.name, n, {}, s);
    return s;
  }
  let visited = 0,
    bytes = 0;
  const stack = [{ n: tree, owner: root, depth: 0 }];
  while (stack.length) {
    const { n, owner, depth } = stack.pop()!;
    if (
      ++visited > 120000 ||
      depth > 192 ||
      bytes > 2000000 ||
      r.symbols.length > 10000
    ) {
      r.diagnostics.push({
        severity: 'ERROR',
        message: 'C/C++ extraction limit reached',
      });
      break;
    }
    let inner = owner;
    const name = field(n, 'name')?.text;
    if (n.type === 'attribute_specifier') continue;
    const typeNode = field(n, 'type');
    const type = typeNode
      ? field(typeNode, 'name') &&
        ['struct_specifier', 'class_specifier', 'enum_specifier'].includes(
          typeNode.type,
        )
        ? field(typeNode, 'name')!.text
        : typeNode.text
      : null;
    if (
      (n.type === 'preproc_function_def' || n.type === 'preproc_def') &&
      name
    ) {
      const macro = symbol(root, n, 'CONSTANT', name);
      macro.metadata = {
        ...macro.metadata,
        macro: true,
        terminatesStatement:
          n.type === 'preproc_function_def' &&
          /^do\s*\{[\s\S]*\}\s*while\s*\(\s*(?:0|false)\s*\)\s*;\s*$/.test(
            field(n, 'value')?.text.trim() ?? '',
          ),
        callable:
          n.type === 'preproc_function_def' ||
          /^[A-Za-z_]\w*$/.test(field(n, 'value')?.text.trim() ?? ''),
      };
    } else if (n.type === 'preproc_include') {
      const path = field(n, 'path')?.text ?? '';
      const value = path.replace(/^["<]|[">]$/g, '');
      r.imports.push({
        moduleSpecifier: value,
        bindings: [],
        isTypeOnly: false,
        isDynamic: !/^["<]/.test(path),
        range: range(n),
      });
      edge(root, 'IMPORTS', value, n, {
        system: path.startsWith('<'),
        dynamic: !/^["<]/.test(path),
      });
    } else if (
      n.type === 'using_declaration' &&
      ['FILE', 'NAMESPACE'].includes(owner.kind)
    ) {
      uses.push(
        n.text
          .replace(/^using\s+/, '')
          .replace(/;$/, '')
          .trim(),
      );
    } else if (n.type === 'namespace_definition') {
      inner = symbol(owner, n, 'NAMESPACE', name ?? '@anonymous');
    } else if (
      [
        'class_specifier',
        'union_specifier',
        'struct_specifier',
        'enum_specifier',
      ].includes(n.type) &&
      field(n, 'body')
    ) {
      const tag =
        name ??
        (n.parent?.type === 'type_definition'
          ? field(n.parent, 'declarator')?.text
          : null);
      if (tag) {
        inner = symbol(
          owner,
          n,
          n.type === 'enum_specifier' ? 'ENUM' : 'CLASS',
          tag,
        );
        const bases = children(n).find((c) => c.type === 'base_class_clause');
        for (const base of children(bases))
          if (base.type !== 'access_specifier')
            edge(inner, 'EXTENDS', base.text, base);
      }
    } else if (n.type === 'alias_declaration' && name)
      symbol(owner, n, 'TYPE_ALIAS', name, type);
    else if (
      [
        'function_definition',
        'declaration',
        'field_declaration',
        'type_definition',
      ].includes(n.type)
    ) {
      for (const d of n.childrenForFieldName('declarator')) {
        if (!d) continue;
        const { name: id, fn } = declarator(d);
        if (!id || id.length > 512) continue;
        if (fn) {
          const parts = id.split('::');
          const cls =
            parts.at(-2) ?? (owner.kind === 'CLASS' ? owner.name : null);
          const s = symbol(
            owner,
            n,
            cls === parts.at(-1) ? 'CONSTRUCTOR' : cls ? 'METHOD' : 'FUNCTION',
            id,
            type,
            fn,
          );
          if (n.type === 'function_definition') inner = s;
        } else {
          const alias = n.type === 'type_definition';
          const s = symbol(
            owner,
            n,
            alias
              ? 'TYPE_ALIAS'
              : owner.kind === 'CLASS'
                ? 'PROPERTY'
                : 'VARIABLE',
            id,
            type,
          );
          const value = field(d, 'value');
          if (s.metadata && type === 'auto' && value)
            s.metadata.type =
              field(value, 'type')?.text ??
              field(value, 'function')?.text ??
              null;
          if (s.metadata && n.parent?.type === 'compound_statement')
            s.metadata.block = range(n.parent);
          if (
            !alias &&
            language === 'CPP' &&
            type &&
            field(n, 'type')?.type !== 'primitive_type' &&
            field(n, 'type')?.type !== 'sized_type_specifier' &&
            !/^(?:u?int(?:8|16|32|64)_t|size_t|va_list)$/.test(type) &&
            type !== 'auto' &&
            !/[&*]/.test(d.text.split('=')[0]) &&
            (!value ||
              ['argument_list', 'initializer_list'].includes(value.type))
          )
            edge(owner, 'INSTANTIATES', type, d, {
              args: children(value).map((v) => v.text),
            });
        }
      }
    } else if (n.type === 'call_expression' || n.type === 'new_expression') {
      bytes += n.endIndex - n.startIndex;
      const fn = field(n, 'function') ?? field(n, 'type');
      if (
        fn &&
        !/^(?:static_cast|const_cast|dynamic_cast|reinterpret_cast)\s*</.test(
          fn.text,
        ) &&
        !(n.type === 'new_expression' && fn.type === 'primitive_type')
      ) {
        const args = children(field(n, 'arguments')).map(original);
        const calleeName = fn.text;
        r.calls.push({
          callerId: owner.id,
          calleeName,
          expression: original(n),
          arguments: args,
          range: range(n),
          isOptional: false,
        });
        edge(
          owner,
          n.type === 'new_expression' ? 'INSTANTIATES' : 'CALLS',
          calleeName,
          n,
          { args },
        );
      }
    }
    for (const child of children(n).reverse())
      stack.push({ n: child, owner: inner, depth: depth + 1 });
  }
  // Report actual error locations. C++ permits an empty declaration after an inline method.
  if (tree.hasError) {
    const todo = [tree];
    while (todo.length) {
      const node = todo.pop()!;
      if (node.isError || node.isMissing) {
        if (
          language === 'CPP' &&
          node.isError &&
          node.text === ';' &&
          node.parent?.type === 'field_declaration_list' &&
          node.previousNamedSibling?.type === 'function_definition'
        )
          continue;
        const { line, column } = range(node).start;
        r.diagnostics.push({
          severity: 'ERROR',
          message: node.isMissing
            ? 'Missing ' + node.type
            : 'Incomplete C/C++ syntax',
          line,
          column,
        });
        break;
      }
      for (const child of node.children.reverse())
        if (child?.hasError || child?.isError || child?.isMissing)
          todo.push(child);
    }
  }
  return r;
}
