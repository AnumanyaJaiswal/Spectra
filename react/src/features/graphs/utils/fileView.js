import { layout } from './layout.js'

export function folder(node) {
  const path = (node.filePath || node.qualifiedName).replaceAll('\\', '/')
  return path.slice(0, Math.max(0, path.lastIndexOf('/'))) || '.'
}

export function fileIndex(graph) {
  const groups = new Map()
  const byId = new Map()
  for (const node of graph.nodes) {
    const path = folder(node)
    if (!groups.has(path)) groups.set(path, {
      id: 'folder:' + path, kind: 'FOLDER', qualifiedName: path, displayName: path,
      incoming: 0, outgoing: 0, files: [],
    })
    const group = groups.get(path)
    group.files.push(node)
    byId.set(node.id, group)
  }
  const links = new Map()
  for (const edge of graph.edges) {
    const a = byId.get(edge.source)
    const b = byId.get(edge.target)
    if (!a || !b || a === b) continue
    const id = JSON.stringify([a.id, b.id])
    if (!links.has(id)) {
      a.outgoing++
      b.incoming++
      links.set(id, { id, source: a.id, target: b.id, kind: 'DEPENDS_ON', count: 0 })
    }
    links.get(id).count += edge.count ?? 1
  }
  const cycles = new Map()
  graph.cycleGroups.forEach((group, i) => group.forEach(id => cycles.set(id, i)))
  return { groups, cycles, folders: { ...graph, nodes: [...groups.values()], edges: [...links.values()] } }
}

export function fileView(graph, index, mode, path, cycle) {
  if (mode === 'folders') return index.folders
  if (mode === 'files' && !path) return graph
  const nodes = graph.nodes.filter(n => mode === 'cycles'
    ? index.cycles.has(n.id) && (!cycle || String(index.cycles.get(n.id)) === cycle)
    : folder(n) === path)
  const ids = new Set(nodes.map(n => n.id))
  const edges = graph.edges.filter(e => ids.has(e.source) && ids.has(e.target) &&
    (mode !== 'cycles' || index.cycles.get(e.source) === index.cycles.get(e.target)))
  return { ...graph, nodes, edges }
}

export function fileLayout(graph, index, focus, axis, direction) {
  const edges = focus && direction !== 'both'
    ? graph.edges.filter(e => (direction === 'in' ? e.target : e.source) === focus)
    : graph.edges
  const result = layout({ ...graph, edges }, focus, axis)
  const { cycles } = index
  for (const node of result.nodes) {
    node.data.cyclic = cycles.has(node.id)
    if (node.data.kind === 'FOLDER') node.data.label += ' (' + node.data.files.length + ')'
  }
  for (const edge of result.edges) {
    const cyclic = cycles.has(edge.source) && cycles.get(edge.source) === cycles.get(edge.target)
    const color = cyclic ? '#be123c' : focus ? (edge.source === focus ? '#0369a1' : '#047857') : '#64748b'
    edge.style = { stroke: color, strokeWidth: cyclic || focus ? 2.4 : 1.6 }
    edge.markerEnd = { ...edge.markerEnd, color }
  }
  return result
}
