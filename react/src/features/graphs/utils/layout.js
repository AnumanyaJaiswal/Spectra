import { preview } from './priority.js'
import dagre from '@dagrejs/dagre'
import { toFlowGraph } from './toFlowGraph.js'

export function layout(graph, focus = '', direction = 'LR') {
  // Focused call subgraphs already reserve discovery paths in callLayout.
  const selected = graph.nodes.length > 100 || graph.edges.length > 180 || focus
    ? preview(graph, focus) : graph
  const flow = toFlowGraph(selected)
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
