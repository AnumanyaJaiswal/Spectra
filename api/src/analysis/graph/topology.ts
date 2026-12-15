// Is file mein hum mainly do algorithms use karenge.
// BFS	Direct aur indirect dependencies find karna
// Kosaraju's Algorithm	Circular dependencies detect karna

type Link = { source: string; target: string };

function adjacency(ids: string[], edges: Link[], reverse = false) {
  const map = new Map(ids.map((id) => [id, [] as string[]]));
  for (const { source, target } of edges)
    map.get(reverse ? target : source)!.push(reverse ? source : target);
  return map;
}

// BFS limits the view. Edges keep the original arrow direction.
export function neighborhood(
  ids: string[],
  edges: Link[],
  start: string,
  depth: number,
  reverse: boolean,
) {
  const next = adjacency(ids, edges, reverse);
  if (!next.has(start)) throw new Error('Unknown focus ID for this graph');
  const seen = new Set([start]);
  let layer = [start];
  for (let d = 0; d < depth && layer.length; d++) {
    const following: string[] = [];
    for (const id of layer)
      for (const neighbor of next.get(id)!)
        if (!seen.has(neighbor)) {
          seen.add(neighbor);
          following.push(neighbor);
        }
    layer = following;
  }
  return seen;
}

// Iterative Kosaraju. One group per cyclic strongly connected component.
export function cyclicGroups(ids: string[], edges: Link[]) {
  const out = adjacency(ids, edges),
    incoming = adjacency(ids, edges, true);
  const visited = new Set<string>(),
    order: string[] = [];
  for (const id of ids) {
    if (visited.has(id)) continue;
    const stack = [{ id, i: 0 }];
    visited.add(id);
    while (stack.length) {
      const frame = stack[stack.length - 1],
        neighbors = out.get(frame.id)!;
      if (frame.i === neighbors.length) {
        order.push(frame.id);
        stack.pop();
        continue;
      }
      const v = neighbors[frame.i++];
      if (!visited.has(v)) {
        visited.add(v);
        stack.push({ id: v, i: 0 });
      }
    }
  }
  visited.clear();
  const groups: string[][] = [];
  for (const id of order.reverse()) {
    if (visited.has(id)) continue;
    const group: string[] = [],
      stack = [id];
    visited.add(id);
    while (stack.length) {
      const current = stack.pop()!;
      group.push(current);
      for (const v of incoming.get(current)!)
        if (!visited.has(v)) {
          visited.add(v);
          stack.push(v);
        }
    }
    if (group.length > 1 || out.get(id)!.includes(id))
      groups.push(group.sort());
  }
  return groups;
}