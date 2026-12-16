import type { Node } from 'web-tree-sitter';
import { randomUUID } from 'node:crypto';
import type { CodeParser } from '../../types/parser.interface.js';
import type {
  SourceFileInput,
  ExtractedSymbol,
  ExtractedRelationship,
  ExtractedParameter,
} from '../../types/analysis.types.js';
import { createFileResult } from '../file-result.js';

const children = (node?: Node | null) =>
  node?.namedChildren.filter((n): n is Node => !!n && n.type !== 'comment') ??
  [];
const field = (n: Node, key: string) => n.childForFieldName(key);
const text = (n: Node, key: string) => field(n, key)?.text ?? null;
const args = (n: Node) => children(field(n, 'arguments')).map((a) => a.text);
function range(n: Node) {
  const a = n.startPosition,
    b = n.endPosition;
  return {
    start: { line: a.row + 1, column: a.column + 1 },
    end: { line: b.row + 1, column: b.column + 1 },
  };
}
function parameters(n: Node): ExtractedParameter[] {
  return children(field(n, 'parameters'))
    .filter((p) => !p.type.endsWith('_separator'))
    .map((p) => {
      const name =
        field(p, 'name') ?? (p.type === 'identifier' ? p : p.firstNamedChild);
      const value = text(p, 'value');
      return {
        name: (name?.text ?? p.text).replace(/^\*+/, ''),
        type: text(p, 'type'),
        optional: value !== null,
        defaultValue: value,
        isRest: p.text.startsWith('*'),
      };
    });
}
function decorators(n: Node) {
  if (n.parent?.type !== 'decorated_definition') return [];
  return children(n.parent)
    .filter((d) => d.type === 'decorator')
    .map((d) => {
      const expr = d.firstNamedChild;
      return {
        name: expr ? (text(expr, 'function') ?? expr.text) : d.text.slice(1),
        arguments: expr ? args(expr) : [],
        range: range(d),
      };
    });
}
export function extractPython(
  parser: CodeParser,
  file: SourceFileInput,
  tree: Node,
) {
  const { root, result: r } = createFileResult(
    parser,
    file,
    'PYTHON',
    range(tree),
  );
  root.range.start = { line: 1, column: 1 };
  function edge(
    source: ExtractedSymbol,
    kind: ExtractedRelationship['kind'],
    name: string,
    n: Node,
    target?: ExtractedSymbol,
  ) {
    const rel: ExtractedRelationship = {
      sourceId: source.id,
      targetId: target?.id ?? null,
      targetName: name,
      kind,
      resolution: target ? 'RESOLVED' : 'UNRESOLVED',
      range: range(n),
    };
    r.relationships.push(rel);
    return rel;
  }
  function declaration(
    n: Node,
    parent: ExtractedSymbol,
    name: string,
    kind: ExtractedSymbol['kind'],
  ) {
    const dec = decorators(n);
    const s: ExtractedSymbol = {
      id: randomUUID(),
      fileId: file.fileId,
      parentId: parent.id,
      name,
      kind,
      qualifiedName: parent.qualifiedName + '.' + name,
      range: range(n),
      decorators: dec,
      parameters: parameters(n),
      returnType: text(n, 'return_type'),
      isStatic: dec.some((d) => d.name === 'staticmethod'),
      isAsync: n.firstChild?.type === 'async',
      isExported: parent === root && !name.startsWith('_'),
    };
    r.symbols.push(s);
    edge(parent, 'CONTAINS', name, n, s);
    if (s.isExported)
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
  function addImport(
    n: Node,
    owner: ExtractedSymbol,
    moduleSpecifier: string,
    importedName: string,
    localName: string,
  ) {
    const binding = { importedName, localName, isTypeOnly: false };
    r.imports.push({
      moduleSpecifier,
      bindings: [binding],
      isTypeOnly: false,
      isDynamic: false,
      range: range(n),
    });
    const e = edge(root, 'IMPORTS', moduleSpecifier, n);
    e.metadata = { scope: owner.id, ...binding };
  }
  // Bound traversal and nested expressions on generated or pathological input.
  let visited = 0,
    captured = 0;
  const stack = [{ n: tree, owner: root, depth: 0 }];
  while (stack.length) {
    const { n, owner, depth } = stack.pop()!;
    if (n.type === 'call' || n.type === 'assignment' || n.type === 'decorator')
      captured += n.endIndex - n.startIndex;
    if (
      ++visited > 100000 ||
      depth > 256 ||
      captured > 4000000 ||
      r.symbols.length >= 10000 ||
      r.relationships.length >= 30000
    ) {
      r.diagnostics.push({
        severity: 'ERROR',
        message: 'Python extraction limit reached',
        ...range(n).start,
      });
      break;
    }
    let inner = owner;
    if (n.isError || n.isMissing) {
      r.diagnostics.push({
        severity: 'ERROR',
        message: n.isMissing ? 'Missing ' + n.type : 'Invalid Python syntax',
        ...range(n).start,
      });
    }
    if (n.type === 'class_definition' || n.type === 'function_definition') {
      const name = text(n, 'name');
      if (name) {
        inner = declaration(
          n,
          owner,
          name,
          n.type === 'class_definition'
            ? 'CLASS'
            : owner.kind === 'CLASS'
              ? name === '__init__'
                ? 'CONSTRUCTOR'
                : 'METHOD'
              : 'FUNCTION',
        );
        for (const base of children(field(n, 'superclasses'))) {
          if (base.type !== 'keyword_argument')
            edge(inner, 'EXTENDS', base.text, base);
        }
      }
    } else if (n.type === 'assignment') {
      const left = field(n, 'left');
      if (left?.type === 'identifier') {
        const variable = declaration(
          n,
          owner,
          left.text,
          /^[A-Z][A-Z0-9_]*$/.test(left.text)
            ? 'CONSTANT'
            : owner.kind === 'CLASS'
              ? 'PROPERTY'
              : 'VARIABLE',
        );
        const rhs = field(n, 'right');
        if (rhs?.type === 'call')
          variable.metadata = { factory: text(rhs, 'function') };
      }
    } else if (
      n.type === 'import_statement' ||
      n.type === 'import_from_statement'
    ) {
      const from = text(n, 'module_name');
      for (const item of n.childrenForFieldName('name')) {
        if (!item) continue;
        const name = text(item, 'name') ?? item.text;
        addImport(
          n,
          owner,
          from ?? name,
          from ? name : '*',
          text(item, 'alias') ?? (from ? name : name.split('.')[0]),
        );
      }
      if (from && children(n).some((c) => c.type === 'wildcard_import'))
        addImport(n, owner, from, '*', '*');
    } else if (n.type === 'call') {
      const fn = field(n, 'function');
      if (fn) {
        const name = fn.text;
        r.calls.push({
          callerId: owner.id,
          calleeName: name,
          expression: n.text,
          arguments: args(n),
          range: range(n),
          isOptional: false,
        });
        const call = edge(owner, 'CALLS', name, n);
        const list = n.parent;
        if (
          list &&
          ['list', 'tuple'].includes(list.type) &&
          list.parent?.type === 'assignment' &&
          text(list.parent, 'left') === 'urlpatterns'
        )
          call.metadata = { urlPattern: true };
      }
    }
    const body = inner === owner ? null : field(n, 'body');
    for (const child of children(n).reverse())
      stack.push({
        n: child,
        depth: depth + 1,
        owner: child.id === body?.id ? inner : owner,
      });
  }
  if (tree.hasError && !r.diagnostics.length)
    r.diagnostics.push({
      severity: 'ERROR',
      message: 'Incomplete Python syntax',
    });
  return r;
}
