import { priority } from './priority.js'
// Yeh callView.js call graph ke liye nodes aur edges ko filter, limit aur layout karne ka logic chalata hai:

import { layout } from './layout.js'

//  graph ka incoming/outgoing index banata hai.
export function callIndex(graph) {
  const nodes = new Map(graph.nodes.map(n => [n.id, n]))
  const incoming = new Map(), outgoing = new Map(), groups = new Map()
  const anonymous = new Set()
  for (const [id, n] of nodes) {
    incoming.set(id, [])
    outgoing.set(id, [])
    if (/(?:^|\.)<anonymous(?:@[^>]+)?>$/i.test(n.displayName || n.name || n.qualifiedName)) anonymous.add(id)
  }
  for (const edge of graph.edges) {
    incoming.get(edge.target).push(edge)
    outgoing.get(edge.source).push(edge)
  }
  graph.cycleGroups?.forEach((group, i) => group.forEach(id => groups.set(id, i)))
  return { nodes, incoming, outgoing, groups, anonymous }
}

// Each walk keeps its own visited set. Never change direction mid-path.
function walk(map, start, end, depth) {
  const paths = new Map([[start, { distance: 0 }]])
  for (const [id, { distance }] of paths) {
    if (distance >= depth) break
    for (const edge of map.get(id)) {
      const next = edge[end]
      if (!paths.has(next)) paths.set(next, { distance: distance + 1, edge })
    }
  }
  return paths
}
// focus node ke aas-paas connected functions dhoondhta hai aur LR graph layout karta hai.
export function callLayout(graph, index, focus, axis = 'LR', direction = 'both', depth = 1) {
  const { nodes, incoming, outgoing, groups, anonymous } = index
  const id = nodes.has(focus) ? focus : ''
  let model, availableNodes = nodes.size, availableEdges = graph.edges.length
  let up = new Map(), down = new Map()
  if (!id) model = layout(graph, '', axis)
  else {
    if (direction !== 'out') up = walk(incoming, id, 'source', depth)
    if (direction !== 'in') down = walk(outgoing, id, 'target', depth)
    const paths = new Map(up)
    for (const [key, path] of down) {
      if (!paths.has(key) || path.distance < paths.get(key).distance) paths.set(key, path)
    }
    const rank = new Map([...paths.keys()].map(k => [k, priority(nodes.get(k), graph.entries)]))
    const ordered = [...paths.keys()].sort((a, b) =>
      paths.get(a).distance - paths.get(b).distance ||
      Number(rank.get(a) === 5) - Number(rank.get(b) === 5) || Number(anonymous.has(a)) - Number(anonymous.has(b)))
    const keep = new Set(ordered.slice(0, 100))
    // Reserve discovery links before filling the rest with induced edges.
    const links = new Set()
    for (const key of keep) if (key !== id) links.add(paths.get(key).edge)
    availableNodes = paths.size
    availableEdges = 0
    for (const edge of graph.edges) {
      if (!paths.has(edge.source) || !paths.has(edge.target)) continue
      availableEdges++
      if (links.size < 180 && keep.has(edge.source) && keep.has(edge.target)) links.add(edge)
    }
    // This subgraph is already selected. Passing focus to layout would remove deeper hops.
    model = layout({ nodes: [...keep].map(k => nodes.get(k)), edges: [...links] }, '', axis)
  }
  for (const node of model.nodes) {
    node.data.focused = node.id === id
    node.data.cyclic = groups.has(node.id)
  }
  for (const edge of model.edges) {
    const { source, target } = edge
    const cyclic = source === target || (groups.has(source) && groups.get(source) === groups.get(target))
    const color = cyclic ? '#be123c' : up.has(source) && up.has(target) ? '#0369a1'
      : down.has(source) && down.has(target) ? '#047857' : '#64748b'
    edge.style = { stroke: color, strokeWidth: 2 }
    edge.markerEnd.color = color
    edge.data.cyclic = cyclic
    if (source === target) edge.type = 'recursive'
    if (edge.data.count > 1) edge.label = '×' + edge.data.count
  }
  return { ...model, availableNodes, availableEdges }
}
