import dagre from '@dagrejs/dagre'

const width = 222,
  height = 74

function place(group, vertical) {
  const { nodes, edges } = group
  for (const n of nodes) n.position = { x: 0, y: 0 }
  const first = edges[0]
  const hub =
    nodes.length >= 12 &&
    first &&
    [first.source, first.target].find((id) => edges.every((e) => e.source === id || e.target === id))
  const point = (node, x, y) => {
    node.position = { x, y }
  }
  if (hub) {
    // Put incoming and outgoing leaves on opposite sides of the hub.
    const incoming = new Set(edges.filter((e) => e.target === hub).map((e) => e.source))
    const step = vertical ? 140 : 304
    const across = vertical ? 280 : 134
    for (const left of [true, false]) {
      const leaves = nodes.filter((n) => n.id !== hub && incoming.has(n.id) === left)
      const span = Math.ceil(Math.sqrt(leaves.length * (vertical ? 0.76 : 2.1))) | 1
      leaves.forEach((n, i) => {
        const a = (left ? -1 : 1) * step * (1 + Math.floor(i / span))
        const b = across * ((i % span) - (span - 1) / 2)
        point(n, vertical ? b : a, vertical ? a : b)
      })
    }
    for (const e of edges) e.data.bus = true
  } else if (nodes.length === 2 && edges.length === 1) {
    point(
      nodes.find((n) => n.id === first.target),
      vertical ? 0 : 310,
      vertical ? 140 : 0,
    )
  } else if (nodes.length > 1) {
    const g = new dagre.graphlib.Graph()
    g.setGraph({ rankdir: vertical ? 'TB' : 'LR', nodesep: 46, ranksep: 88 })
    g.setDefaultEdgeLabel(() => ({}))
    for (const n of nodes) g.setNode(n.id, { width, height })
    for (const e of edges) if (e.source !== e.target) g.setEdge(e.source, e.target)
    dagre.layout(g)
    for (const n of nodes) point(n, g.node(n.id).x, g.node(n.id).y)
  }
  const xs = nodes.map((n) => n.position.x),
    ys = nodes.map((n) => n.position.y)
  const x = Math.min(...xs),
    y = Math.min(...ys)
  const loop = edges.some((e) => e.source === e.target)
  for (const n of nodes) point(n, n.position.x - x, n.position.y - y + (loop && !vertical ? 95 : 0))
  group.w = Math.max(...xs) - x + width + 60 + (loop && vertical ? 90 : 0)
  group.h = Math.max(...ys) - y + height + 56 + (loop && !vertical ? 95 : 0)
}

export function pack(flow, vertical) {
  const adj = new Map(flow.nodes.map((n) => [n.id, []]))
  const byId = new Map(flow.nodes.map((n) => [n.id, n]))
  const groups = [],
    seen = new Map()
  for (const { source, target } of flow.edges) {
    adj.get(source).push(target)
    adj.get(target).push(source)
  }
  for (const n of flow.nodes) {
    if (seen.has(n.id)) continue
    const group = { nodes: [n], edges: [] }
    seen.set(n.id, group)
    groups.push(group)
    for (const member of group.nodes)
      for (const id of adj.get(member.id)) {
        if (!seen.has(id)) {
          seen.set(id, group)
          group.nodes.push(byId.get(id))
        }
      }
  }
  for (const e of flow.edges) seen.get(e.source).edges.push(e)
  for (const group of groups) place(group, vertical)
  const limit = Math.sqrt(groups.reduce((sum, g) => sum + g.w * g.h, 0) * 1.65)
  let x = 0,
    y = 0,
    row = 0
  for (const group of groups.sort((a, b) => b.h - a.h)) {
    if (x && x + group.w > limit) {
      y += row
      x = 0
      row = 0
    }
    for (const n of group.nodes) {
      n.position.x += x
      n.position.y += y
    }
    x += group.w
    row = Math.max(row, group.h)
  }
}
