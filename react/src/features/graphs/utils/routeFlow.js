// Keep the original row index even when several routes share a path or handler.
export function matchingRoutes(routes, query, method) {
  const needle = query.trim().toLowerCase()
  return routes.flatMap((r, index) => {
    if (method && r.method !== method) return []
    const label = [r.method, r.path ?? '(dynamic)', r.framework, r.controller, r.handler, r.file, r.line]
    return label.join(' ').toLowerCase().includes(needle) ? [index] : []
  })
}

export function entryProblem(graph, route, repoId, analysisId) {
  if (!route.handlerId) return 'No resolved handler ID for this route.'
  if (graph?.view !== 'calls' || graph.analysisId !== analysisId || graph.repositoryId !== repoId)
    return 'The calls graph does not match this repository and snapshot.'
  if (!graph.nodes.some(n => n.id === route.handlerId))
    return 'The handler is missing from this calls graph. Only recorded route facts are available.'
  return null
}
