// Ye frontend utility backend response ko React Flow compatible format mein convert karegi.
export function toFlowGraph(graph) {
  const ids = new Set()
  const nodes = graph.nodes.map((node, index) => {
    if (!node.id || ids.has(node.id)) throw new Error('Invalid or duplicate symbol ID')
    ids.add(node.id)
    return {
      id: node.id,
      position: { x: (index % 4) * 300, y: Math.floor(index / 4) * 110 },
      data: { ...node, label: node.displayName || node.name || node.qualifiedName },
    }
  })
  const links = new Set()
  const edges = graph.edges.map(edge => {
    const { source, target, kind } = edge
    if (!ids.has(source) || !ids.has(target)) throw new Error('Missing graph endpoint')
    const id = edge.id || [source, kind, target].join(':')
    if (links.has(id)) throw new Error('Duplicate edge ID')
    links.add(id)
    return { id, source, target, label: kind, data: { ...edge, id } }
  })
  return { ...graph, nodes, edges }
}
