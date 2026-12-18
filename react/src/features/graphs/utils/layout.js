import dagre from '@dagrejs/dagre'
import { toFlowGraph } from './toFlowGraph.js'

const NODE_LIMIT = 100

function prioritizeCalls(graph, focus) {
  const anonymous = new Set(graph.nodes.filter(node =>
    /(?:^|\.)<anonymous(?:@[^>]+)?>$/i.test(node.displayName || node.name || node.qualifiedName)
  ).map(node => node.id))

  const edges = focus
    ? graph.edges.filter(e => e.source === focus || e.target === focus)
    : graph.edges
  const selected = new Set(focus ? [focus] : [])
  function add(id) {
    if (selected.size < NODE_LIMIT) selected.add(id)
  }

  // Prefer named pairs, then other named endpoints, then isolated named symbols.
  for (const { source, target } of edges) {
    if (!anonymous.has(source) && !anonymous.has(target)) {
      add(source)
      add(target)
    }
  }
  for (const { source, target } of edges) {
    if (!anonymous.has(source)) add(source)
    if (!anonymous.has(target)) add(target)
  }
  if (!focus) for (const { id } of graph.nodes) if (!anonymous.has(id)) add(id)

  // Fill spare capacity with connected callbacks before isolated callbacks.
  for (const { source, target } of edges) {
    add(source)
    add(target)
  }
  if (!focus) for (const { id } of graph.nodes) add(id)
  return {
    nodes: graph.nodes.filter(n => selected.has(n.id)),
    edges: edges.filter(e => selected.has(e.source) && selected.has(e.target)),
  }
}

export function layout(graph, focus = '', direction = 'LR') {
  if (graph.view === 'calls' && graph.nodes.length > NODE_LIMIT) {
    graph = prioritizeCalls(graph, focus)
  }
  const ids = new Set()
  const links = []
  // Prioritize direct links for a selected node. Never add an edge without both endpoints.
  if (focus) ids.add(focus)
  for (const edge of graph.edges) {
    if (focus && edge.source !== focus && edge.target !== focus) continue
    if (links.length >= 180) break
    const extra = Number(!ids.has(edge.source)) + Number(edge.target !== edge.source && !ids.has(edge.target))
    if (ids.size + extra > NODE_LIMIT) continue
    ids.add(edge.source)
    ids.add(edge.target)
    links.push(edge)
  }
  if (!focus) for (const n of graph.nodes) {
    if (ids.size >= NODE_LIMIT) break
    ids.add(n.id)
  }
  const flow = toFlowGraph({ nodes: graph.nodes.filter(n => ids.has(n.id)), edges: links })
  const g = new dagre.graphlib.Graph()
  g.setGraph({ rankdir: direction, nodesep: 38, ranksep: 88 })
  g.setDefaultEdgeLabel(() => ({}))
  for (const node of flow.nodes) g.setNode(node.id, { width: 222, height: 74 })
  for (const edge of flow.edges) g.setEdge(edge.source, edge.target)
  dagre.layout(g)
  return {
    nodes: flow.nodes.map(node => {
      const { x, y } = g.node(node.id)
      return { ...node, type: 'symbol', position: { x: x - 111, y: y - 37 },
        data: { ...node.data, vertical: direction === 'TB', focused: node.id === focus } }
    }),
    edges: flow.edges.map(edge => ({
      ...edge, label: undefined, markerEnd: { type: 'arrowclosed', color: '#64748b' },
      style: { stroke: '#8193ac', strokeWidth: 1.6 },
    })),
  }
}
