import { folder } from './fileView.js'

// Ye identify karta hai ki koi particular file kis package ki hai.
export function packageRoot(path, roots) {
  let dir = folder({ filePath: path })
  while (dir !== '.') {
    if (roots.has(dir)) return dir
    const slash = dir.lastIndexOf('/')
    dir = slash < 0 ? '.' : dir.slice(0, slash)
  }
  return '.'
}
// Ye function available framework aur route evidence ke according package ka possible role identify karta hai.
export function roleHint(pkg, routes) {
  const names = new Set((pkg.frameworks || []).filter(f => f.status === 'source-supported').map(f => f.name))
  const hints = []
  if (['React', 'Vue', 'Angular', 'SvelteKit', 'Next.js'].some(n => names.has(n))) hints.push('UI')
  if (routes.length || ['NestJS', 'Express', 'FastAPI', 'Flask', 'Spring Boot'].some(n => names.has(n))) hints.push('HTTP')
  return hints.join(' + ') || 'Unclassified'
}

export function sameSnapshot(data, scope, type) { // scope --> {string ,repoId, analysisId, completedAt}
  return data?.analysisId === scope[2] && (type !== 'graph' ||
    (data.repositoryId === scope[1] && data.view === 'files'))
}

export function architecture(packages, files, routes, mode = 'packages') {
  const roots = new Map(packages.map(p => [p.root, p]))
  const groups = new Map(), paths = new Map(), links = new Map()
  function group(name) {
    if (!groups.has(name)) groups.set(name, {
      id: mode + ':' + name, qualifiedName: name, displayName: name,
      kind: mode === 'packages' ? 'PACKAGE' : 'FOLDER',
      incoming: 0, outgoing: 0, files: [], routes: [], facts: [], relations: [],
    })
    return groups.get(name)
  }
  function owner(path) {
    return group(mode === 'packages' ? packageRoot(path, roots) : folder({ filePath: path }))
  }
  for (const pkg of packages) {
    if (mode === 'packages') group(pkg.root).pkg = pkg
    function fact(path, label) {
      if (path) owner(path).facts.push({ path, label })
    }
    for (const p of new Set([pkg.manifestPath, ...pkg.manifestPaths || []])) fact(p, 'Manifest')
    for (const e of pkg.entryPoints || []) fact(e.path, 'Entry · ' + e.reason)
    for (const f of pkg.frameworks || [])
      for (const path of f.evidence || []) fact(path, f.name + ' · ' + f.status)
    for (const db of pkg.databases || []) fact(db.evidence, 'Database configuration · ' + db.provider)
    for (const e of pkg.importantSourceFiles || []) fact(e.path, e.reason)
  }
  for (const r of routes) if (r.file) owner(r.file).routes.push(r)
  for (const n of files.nodes) {
    const path = n.filePath || n.qualifiedName
    if (!path) continue
    paths.set(n.id, path)
    owner(path).files.push(path)
  }
  for (const edge of files.edges) {
    const from = paths.get(edge.source), to = paths.get(edge.target)
    if (!from || !to || !['IMPORTS','EXPORTS','DEPENDS_ON'].includes(edge.kind)) continue
    const a = owner(from), b = owner(to)
    const relation = { from, to, kind: edge.kind, lines: edge.lines, count: edge.count ?? 1 }
    if (a === b) {
      a.relations.push(relation)
      continue
    }
    a.relations.push(relation)
    b.relations.push(relation)
    const id = JSON.stringify([a.id, b.id])
    if (!links.has(id)) {
      a.outgoing++
      b.incoming++
      links.set(id, { id, source: a.id, target: b.id, kind: 'DEPENDS_ON', count: 0 })
    }
    links.get(id).count += relation.count
  }
  for (const g of groups.values()) {
    if (mode === 'packages') {
      g.hint = roleHint(g.pkg || {}, g.routes)
      if (g.qualifiedName === '.' && !g.pkg?.manifestPath && !g.pkg?.manifestPaths?.length) {
        g.kind = 'ROOT FILES'
        g.displayName = 'Root / unassigned'
      }
    }
    g.displayName += ' · ' + g.files.length + ' files'
    if (g.pkg?.language) g.kind = g.pkg.language
  }
  return { view: 'architecture', staticAnalysisStatus: files.staticAnalysisStatus, nodes: [...groups.values()], edges: [...links.values()], cycleGroups: [] }
}
