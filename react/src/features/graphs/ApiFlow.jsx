import { SourceContext } from './sourceContext'
import { useTrail } from './useTrail'
import { useContext, useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import GraphCanvas from './GraphCanvas'
import { entryProblem, matchingRoutes } from './utils/routeFlow.js'

const field = 'min-w-0 rounded-md border border-slate-300 bg-white px-3 py-2 text-sm'
const list = values => values?.join(', ') || 'None recorded'

export default function ApiFlow({ report, api, scope }) {
  const [, repoId, analysisId] = scope
  const [query, setQuery] = useState('')
  const [method, setMethod] = useState('')
  const trail = useTrail({ selected: '' })
  const { selected } = trail.state
  const routes = report.routes
  const matches = useMemo(() => matchingRoutes(routes, query, method), [routes, query, method])
  if (report.analysisId !== analysisId) return <p role="alert">Route snapshot mismatch.</p>
  if (!routes.length) return <p role="status">No supported routes detected in this snapshot.</p>
  const route = selected === '' ? null : routes[Number(selected)]
  return <section aria-label="API flow" className="min-w-0 space-y-3">
    <div className="flex flex-wrap gap-2">
      <input className={field + ' flex-1'} aria-label="Find route" placeholder="Search path, handler or file"
        value={query} onChange={e => { setQuery(e.target.value); trail.clear({ selected: '' }) }} />
      <select className={field} aria-label="HTTP method" value={method}
        onChange={e => { setMethod(e.target.value); trail.clear({ selected: '' }) }}>
        <option value="">All methods</option>
        {[...new Set(routes.map(r => r.method))].sort().map(m => <option key={m}>{m}</option>)}
      </select>
    </div>
    <select className={field + ' w-full'} aria-label="Choose route" value={selected}
      disabled={!matches.length} onChange={e => trail.push({ selected: e.target.value })}>
      <option value="">{matches.length ? 'Choose a route (' + matches.length + ')' : 'No matching routes'}</option>
      {matches.map(i => {
        const r = routes[i]
        return <option key={i} value={i}>#{i+1} · {r.method} {r.path ?? '(dynamic)'} · {r.handler} · {r.file}:{r.line}</option>
      })}
    </select>
    {!route && trail.canBack && <button onClick={trail.back}>← Back</button>}
    {route && <RouteDetails key={selected} {...{ route, report, scope, api, repoId, analysisId, trail }} />}
  </section>
}

function RouteDetails({ route: r, report, scope, api, repoId, analysisId, trail }) {
  const open = useContext(SourceContext)
  const params = { view: 'calls' }
  const graph = useQuery({
    queryKey: [...scope, 'graph', params],
    queryFn: ({ signal }) => api.report('graph', params, signal),
    enabled: Boolean(r.handlerId),
    retry: false,
  })
  const direct = r.handlerId ? report.callsByHandler?.[r.handlerId] ?? [] : []
  const problem = entryProblem(graph.data, r, repoId, analysisId)
  return <>
    <div className="space-y-2 rounded-lg border border-slate-200 bg-slate-50 p-4 text-sm [wrap:anywhere]">
      <h3 className="font-semibold">{r.method} {r.path ?? '(dynamic path)'} → {r.controller && r.controller + '.'}{r.handler || 'Unknown handler'}</h3>
      <p>{r.framework} · {r.scope} · {r.file}:{r.line}</p>
      {r.scope === 'ROUTER' && <p>Router-relative path. A mount prefix may apply.</p>}
      {open && r.line && <button className={field} onClick={e => open({
        repositoryId: repoId, analysisId, path: r.file, kind: 'Route', start: r.line, end: r.line,
      }, e.currentTarget)}>Open route · L{r.line}</button>}
      <p>Parameters · {list(r.parameters)}</p>
      <p>Middleware · {list(r.middleware)}</p>
      <p>Decorators · {list(r.decorators)}</p>
      <details>
        <summary className="cursor-pointer">Recorded direct calls ({direct.length})</summary>
        <ul className="max-h-48 overflow-auto">
          {direct.map((c, i) => <li key={i}>{c.target?.qualifiedName || c.targetName || 'Unknown target'} · {c.resolution} · Line {c.line ?? '—'}</li>)}
        </ul>
      </details>
      <p>Arrows show possible calls, not runtime order. Unresolved and external targets may appear only in the direct list.</p>
    </div>
    {problem && trail.canBack && <button onClick={trail.back}>← Back</button>}
    {!r.handlerId ? <p role="status">{problem}</p>
      : graph.isError ? <p role="alert">{graph.error.message} <button onClick={() => graph.refetch()}>Retry graph</button></p>
      : graph.isPending ? <p role="status">Loading handler calls…</p>
      : problem ? <p role="status">{problem}</p>
      : <GraphCanvas revision={scope.at(-1)} key={r.handlerId} graph={graph.data} trail={trail} entryId={r.handlerId} />}
  </>
}
