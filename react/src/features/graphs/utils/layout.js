import { preview } from './priority.js'
import { pack } from './compact.js'
import { lanes } from './geometry.js'
import { toFlowGraph } from './toFlowGraph.js'

export function layout(graph, focus = '', direction = 'LR') {
  // Focused call subgraphs already reserve discovery paths in callLayout.
  const selected = graph.nodes.length > 100 || graph.edges.length > 180 || focus
    ? preview(graph, focus) : graph
  const flow = toFlowGraph(selected)
  pack(flow, direction === 'TB')
  lanes(flow.edges, direction === 'TB')
  return {
    nodes: flow.nodes.map(node => {
      return { ...node, type: 'symbol',
        data: { ...node.data, vertical: direction === 'TB', focused: node.id === focus } }
    }),
    edges: flow.edges.map(edge => ({
      ...edge, label: undefined, markerEnd: { type: 'arrowclosed', color: '#64748b' },
      style: { stroke: '#8193ac', strokeWidth: 1.6 },
    })),
  }
}
