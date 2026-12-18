import dagre from '@dagrejs/dagre'
import { toFlowGraph } from './toFlowGraph.js'

export function layout(graph, focus = '', direction = 'LR') {
  const ids = new Set()
  const links = []
  // Prioritize direct links for a selected node. Never add an edge without both endpoints.
  if (focus) ids.add(focus)
  for (const edge of graph.edges) {
    if (focus && edge.source !== focus && edge.target !== focus) continue
    if (links.length >= 180) break
    const extra = Number(!ids.has(edge.source)) + Number(edge.target !== edge.source && !ids.has(edge.target))
    if (ids.size + extra > 100) continue
    ids.add(edge.source)
    ids.add(edge.target)
    links.push(edge)
  }
  if (!focus) for (const n of graph.nodes) {
    if (ids.size >= 100) break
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
