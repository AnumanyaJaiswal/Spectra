import type { Node } from 'web-tree-sitter';
import type { ExtractedRelationship } from '../../types/analysis.types.js';

type Chain = {
  receiver: string;
  steps: string[];
  arity: number[];
  uriOwner?: string;
};
// Temporary facts only. Never retain syntax nodes or another copy of the source.
export const chains = new WeakMap<ExtractedRelationship, Chain>();
function read(start: Node): Chain | undefined {
  let n: Node | null = start;
  const steps: string[] = [],
    arity: number[] = [];
  while (n && steps.length < 16) {
    if (n.type === 'method_invocation') {
      const method = n.childForFieldName('name');
      if (!method) return;
      arity.unshift(n.childForFieldName('arguments')?.namedChildCount ?? 0);
      steps.unshift(method.text);
      n = n.childForFieldName('object');
    } else if (n.type === 'call_expression') {
      const nav: Node | null = n.firstNamedChild;
      if (nav?.type !== 'navigation_expression') return;
      const method = nav.lastNamedChild?.lastNamedChild;
      if (!method) return;
      const suffix = n.lastNamedChild;
      const args = suffix?.namedChildren.find(
        (x) => x?.type === 'value_arguments',
      );
      arity.unshift(
        (args?.namedChildCount ?? 0) +
          (suffix?.namedChildren.some((x) => x?.type === 'annotated_lambda')
            ? 1
            : 0),
      );
      steps.unshift(method.text);
      n = nav.firstNamedChild;
    } else {
      if (n.endIndex - n.startIndex > 180) return;
      const receiver = n.text.replaceAll('?.', '.');
      if (!/^(?:this\.)?[\w$]+$/.test(receiver)) return;
      return { receiver, steps, arity };
    }
  }
}
export function captureChain(e: ExtractedRelationship, n: Node) {
  const info = read(n);
  if (!info) return;
  chains.set(e, info);
  if (info.steps[0] !== 'path') return;
  // Require a direct uri(builder -> ...) or uri { it... } context.
  let p = n.parent;
  for (let i = 0; p && i < 24; i++, p = p.parent) {
    if (!['lambda_expression', 'lambda_literal'].includes(p.type)) continue;
    const param =
      p.type === 'lambda_expression'
        ? p.childForFieldName('parameters')?.text
        : (p.namedChildren.find((c) => c?.type === 'lambda_parameters')?.text ??
          'it');
    if (param !== info.receiver) return;
    const host =
      p.type === 'lambda_expression'
        ? p.parent?.parent
        : p.parent?.parent?.parent;
    if (!host) return;
    const parent = read(host);
    if (
      parent &&
      parent.steps.length === 2 &&
      parent.steps[1] === 'uri' &&
      /^(get|post|put|delete|patch|head|options)$/.test(parent.steps[0])
    )
      info.uriOwner = parent.receiver;
    return;
  }
}
