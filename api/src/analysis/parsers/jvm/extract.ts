import { captureChain } from './chain.js';
import { randomUUID } from 'node:crypto';
import type { Node } from 'web-tree-sitter';
import type { CodeParser } from '../../types/parser.interface.js';
import type {
  SourceFileInput,
  ExtractedSymbol as Sym,
  ExtractedRelationship as Edge,
} from '../../types/analysis.types.js';
import { createFileResult } from '../file-result.js';

const kids = (n?: Node | null) =>
  n?.namedChildren.filter(
    (x): x is Node => !!x && !x.type.includes('comment'),
  ) ?? [];
const child = (n: Node | null | undefined, ...types: string[]) =>
  kids(n).find((x) => types.includes(x.type));
const field = (n: Node, key: string) => n.childForFieldName(key);
function range(n: Node) {
  const point = ({ row, column }: Node['startPosition']) => ({
    line: row + 1,
    column: column + 1,
  });
  return { start: point(n.startPosition), end: point(n.endPosition) };
}
const typeKinds = ['CLASS', 'INTERFACE', 'ENUM'];
function params(n: Node) {
  const list =
    field(n, 'parameters') ??
    child(n, 'primary_constructor', 'function_value_parameters');
  return kids(list)
    .filter((x) => x.type.endsWith('parameter'))
    .map((p) => {
      const name =
        field(p, 'name') ??
        child(p, 'simple_identifier') ??
        child(child(p, 'variable_declarator'), 'identifier');
      const type =
        field(p, 'type') ??
        child(p, 'user_type', 'nullable_type', 'function_type') ??
        (p.type === 'spread_parameter' ? p.firstNamedChild : null);
      const val =
        p.nextSibling?.type === '=' ? (p.nextNamedSibling?.text ?? null) : null;
      return {
        name: name?.text ?? p.text,
        type: type?.text ?? null,
        optional: val !== null,
        defaultValue: val,
        isRest: p.type === 'spread_parameter' || /^vararg\b/.test(p.text),
      };
    });
}
function kind(n: Node, owner: Sym): Sym['kind'] | undefined {
  switch (n.type) {
    case 'class_declaration':
      return n.children.some((c) => c?.type === 'interface')
        ? 'INTERFACE'
        : /\benum\b/.test(child(n, 'modifiers')?.text ?? '')
          ? 'ENUM'
          : 'CLASS';
    case 'record_declaration':
    case 'object_declaration':
      return 'CLASS';
    case 'enum_declaration':
      return 'ENUM';
    case 'interface_declaration':
      return 'INTERFACE';
    case 'constructor_declaration':
    case 'secondary_constructor':
      return 'CONSTRUCTOR';
    case 'method_declaration':
      return 'METHOD';
    case 'function_declaration':
      return typeKinds.includes(owner.kind) ? 'METHOD' : 'FUNCTION';
    case 'class_parameter':
      return child(n, 'binding_pattern_kind') ? 'PROPERTY' : undefined;
    case 'property_declaration':
    case 'variable_declarator':
      return typeKinds.includes(owner.kind) ? 'PROPERTY' : 'VARIABLE';
  }
}
export function extractJvm(
  parser: CodeParser,
  file: SourceFileInput,
  lang: 'JAVA' | 'KOTLIN',
  tree: Node,
) {
  const { root, result: r } = createFileResult(parser, file, lang, range(tree));
  root.range.start = { line: 1, column: 1 };
  const pkg = child(tree, 'package_declaration', 'package_header');
  root.metadata = {
    packageName: child(pkg, 'identifier', 'scoped_identifier')?.text ?? '',
  };
  function edge(
    owner: Sym,
    kind: Edge['kind'],
    name: string,
    n: Node,
    target?: Sym,
  ) {
    const e: Edge = {
      sourceId: owner.id,
      kind,
      targetName: name,
      targetId: target?.id ?? null,
      resolution: target ? 'RESOLVED' : 'UNRESOLVED',
      range: range(n),
    };
    r.relationships.push(e);
    return e;
  }
  function declare(n: Node, owner: Sym, k: Sym['kind']) {
    const name =
      field(n, 'name')?.text ??
      (k === 'CONSTRUCTOR'
        ? owner.name
        : (child(n, 'simple_identifier', 'type_identifier')?.text ??
          child(child(n, 'variable_declaration'), 'simple_identifier')?.text));
    if (!name) return owner;
    const container = n.type === 'variable_declarator' ? n.parent : n;
    const mods = child(container, 'modifiers');
    const flags = mods?.text ?? '';
    const dec = kids(mods)
      .filter((a) => a.type.endsWith('annotation'))
      .map((a) => {
        const ctor = child(a, 'constructor_invocation');
        return {
          name:
            field(a, 'name')?.text ??
            child(ctor ?? a, 'user_type')?.text ??
            a.text.slice(1).split('(')[0],
          arguments: kids(
            field(a, 'arguments') ?? child(ctor, 'value_arguments'),
          ).map((x) => x.text),
          range: range(a),
        };
      });
    // Kotlin can split a leading annotation chain into a sibling expression.
    if (
      lang === 'KOTLIN' &&
      k === 'CLASS' &&
      n.previousNamedSibling?.type === 'prefix_expression'
    ) {
      let expr: Node | undefined = n.previousNamedSibling;
      const recovered: typeof dec = [];
      while (expr?.type === 'prefix_expression' && recovered.length < 32) {
        const annotation = child(expr, 'annotation');
        if (!annotation) break;
        const arg = child(expr, 'parenthesized_expression');
        const ctor = child(annotation, 'constructor_invocation');
        const label = child(ctor ?? annotation, 'user_type')?.text;
        if (label)
          recovered.push({
            name: label,
            arguments: kids(arg ?? child(ctor, 'value_arguments')).map(
              (a) => a.text,
            ),
            range: range(annotation),
          });
        expr = child(expr, 'prefix_expression');
      }
      dec.unshift(...recovered);
    }
    const type =
      (container && field(container, 'type')) ||
      (n.type === 'class_parameter' &&
        child(n, 'user_type', 'nullable_type')) ||
      child(child(n, 'variable_declaration'), 'user_type', 'nullable_type') ||
      kids(n).find(
        (t) =>
          ['user_type', 'nullable_type', 'function_type'].includes(t.type) &&
          t.startIndex >=
            (child(n, 'function_value_parameters')?.endIndex ?? Infinity),
      );
    const initial =
      field(n, 'value') ?? child(n, 'call_expression', 'string_literal');
    const inferred =
      initial?.type === 'string_literal'
        ? 'String'
        : initial?.type === 'object_creation_expression'
          ? field(initial, 'type')?.text
          : initial?.type === 'call_expression'
            ? initial.firstNamedChild?.text
            : undefined;
    const s: Sym = {
      id: randomUUID(),
      fileId: file.fileId,
      parentId: owner.id,
      name,
      qualifiedName: owner.qualifiedName + '.' + name,
      kind:
        /\bconst\b|\bstatic\s+final\b/.test(flags) &&
        ['PROPERTY', 'VARIABLE'].includes(k)
          ? 'CONSTANT'
          : k,
      range: range(n),
      parameters: params(n),
      returnType: type?.text ?? null,
      decorators: dec,
      isAsync: /\bsuspend\b/.test(flags),
      isStatic:
        /\bstatic\b/.test(flags) || dec.some((d) => d.name === 'JvmStatic'),
      isExported:
        owner === root &&
        !/\bprivate\b/.test(flags) &&
        (lang === 'KOTLIN' || /\bpublic\b/.test(flags)),
      metadata: {
        syntax: n.type,
        private: /\bprivate\b/.test(flags),
        inferredType: inferred ?? null,
      },
    };
    r.symbols.push(s);
    edge(owner, 'CONTAINS', name, n, s);
    if (s.isExported)
      r.exports.push({
        name,
        exportedName: name,
        isDefault: false,
        isTypeOnly: false,
        moduleSpecifier: null,
        range: s.range,
      });
    for (const t of kids(n)) {
      if (t.type === 'superclass')
        edge(s, 'EXTENDS', kids(t)[0]?.text ?? '', t);
      if (['super_interfaces', 'extends_interfaces'].includes(t.type))
        for (const base of kids(child(t, 'type_list')))
          edge(
            s,
            t.type === 'super_interfaces' ? 'IMPLEMENTS' : 'EXTENDS',
            base.text,
            base,
          );
      if (t.type === 'delegation_specifier') {
        const ctor = child(t, 'constructor_invocation');
        const base = child(ctor ?? t, 'user_type');
        if (base)
          edge(
            s,
            ctor || s.kind === 'INTERFACE' ? 'EXTENDS' : 'IMPLEMENTS',
            base.text,
            base,
          );
      }
    }
    return s;
  }
  const stack = [{ n: tree, owner: root, depth: 0 }];
  let count = 0,
    bytes = 0;
  while (stack.length) {
    const { n, owner, depth } = stack.pop()!;
    let next = owner;
    const k = kind(n, owner);
    if (
      k ||
      [
        'call_expression',
        'method_invocation',
        'object_creation_expression',
      ].includes(n.type)
    )
      bytes += n.endIndex - n.startIndex;
    if (
      ++count > 100000 ||
      depth > 256 ||
      bytes > 4000000 ||
      r.symbols.length >= 10000 ||
      r.relationships.length >= 30000
    ) {
      r.diagnostics.push({
        severity: 'ERROR',
        message: 'JVM extraction limit reached',
        ...range(n).start,
      });
      break;
    }
    if (n.isMissing || n.isError)
      r.diagnostics.push({
        severity: 'ERROR',
        message: n.isMissing
          ? 'Missing ' + n.type
          : 'Invalid ' + lang + ' syntax',
        ...range(n).start,
      });
    if (['import_declaration', 'import_header'].includes(n.type)) {
      const spec = child(n, 'identifier', 'scoped_identifier')?.text;
      if (spec) {
        const star = n.text.includes('*');
        const local =
          child(n, 'import_alias')?.lastNamedChild?.text ??
          spec.split('.').at(-1)!;
        const moduleSpecifier = spec + (star ? '.*' : '');
        r.imports.push({
          moduleSpecifier,
          bindings: [
            {
              localName: star ? '*' : local,
              importedName: star ? '*' : spec.split('.').at(-1)!,
              isTypeOnly: false,
            },
          ],
          isDynamic: false,
          isTypeOnly: false,
          range: range(n),
        });
        edge(root, 'IMPORTS', moduleSpecifier, n).metadata = {
          localName: local,
        };
      }
    } else if (k) {
      const s = declare(n, owner, k);
      if (!['VARIABLE', 'CONSTANT', 'PROPERTY'].includes(k)) next = s;
    } else if (
      [
        'method_invocation',
        'object_creation_expression',
        'call_expression',
      ].includes(n.type)
    ) {
      const object = field(n, 'object');
      const name =
        n.type === 'call_expression'
          ? n.firstNamedChild?.text
          : n.type === 'object_creation_expression'
            ? field(n, 'type')?.text
            : (object ? object.text + '.' : '') + field(n, 'name')?.text;
      if (name) {
        const args = kids(
          field(n, 'arguments') ??
            child(child(n, 'call_suffix'), 'value_arguments'),
        ).map((x) => x.text);
        r.calls.push({
          callerId: owner.id,
          calleeName: name,
          expression: n.text,
          arguments: args,
          range: range(n),
          isOptional: name.includes('?.'),
        });
        const call = edge(
          owner,
          n.type === 'object_creation_expression' ? 'INSTANTIATES' : 'CALLS',
          name,
          n,
        );
        call.metadata = { arity: args.length };
        captureChain(call, n);
      }
    }
    for (const c of kids(n).reverse())
      stack.push({ n: c, owner: next, depth: depth + 1 });
  }
  if (tree.hasError && !r.diagnostics.length)
    r.diagnostics.push({
      severity: 'ERROR',
      message: 'Incomplete ' + lang + ' syntax',
    });
  return r;
}
