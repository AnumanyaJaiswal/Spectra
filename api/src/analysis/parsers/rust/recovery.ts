import type { Node } from 'web-tree-sitter';

// Only inspect subtrees already flagged by the grammar. Keep UTF-16 offsets.
export function rustRecovery(root: Node, source: string) {
  const pending = [root],
    edits = new Map<number, string>();
  let first: Node | undefined,
    visited = 0;
  while (pending.length && ++visited <= 120000) {
    const node = pending.pop()!;
    if (node.isError || node.isMissing) {
      if (!first || first === root) first = node;
      const i = node.startIndex,
        parent = node.parent?.type;
      if (node.endIndex - i <= 512) {
        const token = node.text;
        if (parent === 'struct_pattern' && /^(0|[1-9]\d*)\s*:$/.test(token))
          edits.set(i, 'x');
        else if (parent === 'match_block' && /^default\s*@$/.test(token))
          edits.set(i, 'z');
        else if (
          parent === 'scoped_identifier' &&
          node.parent?.parent?.type === 'match_pattern' &&
          /^@\s*\w+$/.test(token) &&
          node.parent.firstNamedChild?.text === 'default'
        )
          edits.set(node.parent.firstNamedChild.startIndex, 'z');
        else if (
          parent === 'token_tree' &&
          token === '$' &&
          source.slice(i - 1, i + 2) === '[$]'
        )
          edits.set(i, 'z');
        else if (
          /^\w+(?:::\w+)*::<[\w:]+>\s*>$/.test(token) &&
          /<\s*$/.test(source.slice(Math.max(0, i - 128), i))
        )
          edits.set(i + token.indexOf('::<'), '  ');
      }
    }
    if (edits.size > 256) return { first };
    for (let j = node.childCount - 1; j >= 0; j--) {
      const c = node.child(j);
      if (c?.hasError) pending.push(c);
    }
  }
  if (!edits.size || pending.length) return { first };
  const chars = source.split('');
  for (const [i, value] of edits)
    for (let j = 0; j < value.length; j++) chars[i + j] = value[j];
  return { first, candidate: chars.join('') };
}
