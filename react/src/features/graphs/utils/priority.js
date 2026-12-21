const tests = /(?:^|\/)(?:__tests__|tests?|specs?|e2e|fixtures?|__mocks__)(?:\/|$)|(?:^|\/)(?:test_.+|.+(?:[._-](?:test|spec|e2e|tests)|Tests?))\.[^.]+$|\.(?:test|spec|e2e)\./
const start = /(?:^|\/)(?:main|index|app|server|bootstrap|program|manage|__main__|application|app\.module)\.[^.]+$/i

export function priority(n, entries) {
  const path = (n.filePath || n.qualifiedName || '').replaceAll('\\', '/')
  if (tests.test(path) || tests.test(path.toLowerCase()) || /(?:^|\/)src\/test\//i.test(path)) return 5
  if (entries?.has(path) || start.test(path) || n.facts?.some(f => f.label?.startsWith('Entry · '))) return 0
  return /(?:^|\/)src\//.test(path) ? 1 : 2
}

// Choose real endpoints before applying the link limit. Search keeps the full input.
export function preview(graph, focus = '') {
  const rank = new Map(graph.nodes.map(n => [n.id, priority(n, graph.entries)]))
  const degree = new Map()
  const eligible = new Set(focus ? [focus] : rank.keys())
  const edges = graph.edges.filter(e => {
    if (focus && e.source !== focus && e.target !== focus) return false
    for (const id of [e.source, e.target]) {
      eligible.add(id)
      degree.set(id, (degree.get(id) || 0) + 1)
    }
    return true
  })
  const anonymous = n => Number(/<anonymous(?:@[^>]+)?>$/i.test(n.displayName || n.name || n.qualifiedName))
  const nodes = graph.nodes.filter(n => eligible.has(n.id)).sort((a,b) =>
    Number(b.id === focus) - Number(a.id === focus) ||
    Number(rank.get(a.id) === 5) - Number(rank.get(b.id) === 5) ||
    anonymous(a) - anonymous(b) || rank.get(a.id) - rank.get(b.id) ||
    (degree.get(b.id) || 0) - (degree.get(a.id) || 0)).slice(0,100)
  const keep = new Set(nodes.map(n => n.id))
  const score = e => Math.max(rank.get(e.source), rank.get(e.target))
  const chosen = edges.filter(e => keep.has(e.source) && keep.has(e.target))
    .sort((a,b) => score(a) - score(b) || rank.get(a.source) - rank.get(b.source))
  return { nodes: graph.nodes.filter(n => keep.has(n.id)), edges: chosen.slice(0,180) }
}
