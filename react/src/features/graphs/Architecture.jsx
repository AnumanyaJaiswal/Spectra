import { useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import GraphCanvas from './GraphCanvas'
import { architecture, sameSnapshot } from './utils/architecture.js'

const button = 'rounded border border-slate-300 px-3 py-1 hover:bg-blue-50 aria-pressed:bg-blue-100'
const emptyFiles = { nodes: [], edges: [] }

function EvidenceList({ title, rows, children }) {
  const [limit, setLimit] = useState(30)
  if (!rows.length) return null
  return <details className="py-1">
    <summary className="cursor-pointer font-medium">{title} ({rows.length})</summary>
    <ul className="divide-y divide-slate-200">
      {rows.slice(0, limit).map((row, i) => <li className="py-1" key={i}>{children(row)}</li>)}
    </ul>
    {limit < rows.length && <button className={button} onClick={() => setLimit(limit + 30)}>Show more</button>}
  </details>
}

function Evidence({ node, entries, openFile, close }) {
  function source(path) {
    const file = entries.get(path)
    if (!file || file.skipReason) return <span>{path} (preview unavailable)</span>
    return <button className="text-left text-blue-800 underline" onClick={() => {
      close()
      openFile(file)
    }}>{path}</button>
  }
  return <div className="max-h-64 overflow-auto bg-slate-50 p-3 text-sm [wrap:anywhere]">
    <strong>{node.qualifiedName}</strong> · {node.files.length} graph files · {node.routes.length} routes
    {node.hint && <p>Inferred role · {node.hint} · Framework and route hints only</p>}
    {node.pkg?.frameworks?.map(f => <span key={f.name} className="mr-3">{f.name} ({f.status})</span>)}
    {node.pkg?.warnings?.map((w, i) => <p key={i}>{w}</p>)}
    <EvidenceList title="Scanner evidence" rows={node.facts}>
      {f => <>{f.label} · {source(f.path)}</>}
    </EvidenceList>
    <EvidenceList title="Routes" rows={node.routes}>
      {r => <>{r.method} {r.path ?? '(dynamic)'} · {r.scope} · {r.handler} · {source(r.file)}:{r.line}</>}
    </EvidenceList>
    <EvidenceList title="File relationships including internal links" rows={node.relations}>
      {r => <>{source(r.from)} → {source(r.to)} · {r.kind} ×{r.count} {r.lines?.length ? '· Source lines ' + r.lines.join(', ') : ''}</>}
    </EvidenceList>
    <EvidenceList title="Graph files" rows={node.files}>{source}</EvidenceList>
  </div>
}

function useReport(api, scope, name, params) {
  return useQuery({
    queryKey: [...scope, name, params],
    queryFn: ({ signal }) => api.report(name, params, signal),
    retry: false,
  })
}

export default function Architecture({ api, scope, scan, entries, openFile }) {
  const [mode, setMode] = useState('packages')
  const files = useReport(api, scope, 'graph', { view: 'files' })
  const routes = useReport(api, scope, 'routes', {})
  const sources = [['scan', scan], ['graph', files], ['routes', routes]]
  const byPath = useMemo(() => new Map(entries.filter(e => e.type === 'blob').map(e => [e.path, e])), [entries])
  const model = useMemo(() => architecture(
    sameSnapshot(scan.data, scope, 'scan') ? scan.data.report.packages : [],
    sameSnapshot(files.data, scope, 'graph') ? files.data : emptyFiles,
    sameSnapshot(routes.data, scope, 'routes') ? routes.data.routes : [], mode,
  ), [scan.data, files.data, routes.data, scope, mode])
  if (sources.some(([, q]) => q.isPending)) return <p role="status">Loading architecture…</p>
  const version = sources.map(([, q]) => q.dataUpdatedAt).join('-')
  return <section className="min-w-0 space-y-3 text-sm" aria-label="Architecture">
    {sources.map(([name, q]) => q.isError
      ? <p role="alert" key={name}>{name} unavailable · {q.error.message} <button className={button} onClick={() => q.refetch()}>Retry {name}</button></p>
      : !sameSnapshot(q.data, scope, name) && <p role="alert" key={name}>Excluded mismatched {name} report.</p>)}
    <div className="flex flex-wrap items-center gap-2">
      {['packages', 'folders'].map(m => <button key={m} className={button + ' capitalize'}
        aria-pressed={mode === m} onClick={() => setMode(m)}>{m}</button>)}
      <strong>{model.nodes.length} {mode} · {model.edges.length} directed links</strong>
    </div>
    <p>Counts cover graph files. Arrows group imports, exports and dependencies across {mode}.
      {' '}Missing links may reflect incomplete analysis. Database configuration alone does not establish a query.</p>
    {!model.nodes.length ? <p role="status">No architecture evidence available in this view.</p> :
      <GraphCanvas key={mode + version} graph={model} EvidencePanel={Inspector}
        evidenceProps={{ model, mode, byPath, openFile }} />}
  </section>
}

function Inspector({ model, mode, byPath, openFile, node, select, close }) {
  return <>
  <select className="mx-3 rounded border border-slate-300 p-2" aria-label="Inspect group"
    value={node?.id || ''} onChange={e => select(e.target.value)}>
    <option value="">All {mode}</option>
    {model.nodes.map(n => <option key={n.id} value={n.id}>
      {n.displayName} · {n.routes.length} routes {n.hint && '· Inferred role ' + n.hint}
    </option>)}
  </select>
  {node && <Evidence key={node.id} {...{ node, openFile, close }} entries={byPath} />}
</>
}
