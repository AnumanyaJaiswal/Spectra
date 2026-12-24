import AnalysisProgress from '../features/jobs/AnalysisProgress'
import Explain from './Explain'
import { useTrail } from '../features/graphs/useTrail'
import { lazy, Suspense, useState } from 'react'
import { useQuery, useMutation } from '@tanstack/react-query'
import { staticApi } from '../api/analysis'

const Architecture = lazy(() => import('../features/graphs/Architecture'))
const ApiFlow = lazy(() => import('../features/graphs/ApiFlow'))
const GraphCanvas = lazy(() => import('../features/graphs/GraphCanvas'))

const button =
  'rounded-md border border-slate-300 px-3 py-1.5 text-sm font-medium hover:bg-blue-50 disabled:opacity-50'
const tabs = ['summary', 'symbols', 'relationships', 'routes', 'API flow', 'graph', 'architecture', 'AI explain']

export default function AnalysisPanel({ repoId, analysisId, evidence }) {
  const api = staticApi(repoId, analysisId)
  const key = ['static', repoId, analysisId]
  const status = useQuery({
    queryKey: key,
    queryFn: ({ signal }) => api.status(signal),
    staleTime: 0,
    retry: false,
    refetchInterval: ({ state }) =>
      state.error || state.data?.expired
        ? false
        : ['PENDING', 'RUNNING'].includes(state.data?.status)
          ? 3000
          : false,
  })
  const run = useMutation({
    mutationFn: api.start,
    onSuccess: () => status.refetch(),
  })
  const data = status.data
  const ready = ['COMPLETED', 'PARTIAL'].includes(data?.status)
  return (
    <section className="space-y-4 rounded-lg border border-slate-200 bg-white p-5">
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="mr-auto text-lg font-bold">Static analysis</h2>
        <span
          role="status"
          className="rounded bg-slate-100 px-2 py-1 text-xs font-semibold"
        >
          {data?.expired
            ? 'EXPIRED'
            : data?.status || (status.isError ? 'Unavailable' : 'Checking…')}
        </span>
        <button
          className={button}
          disabled={status.isFetching || run.isPending}
          onClick={() => status.refetch()}
        >
          Refresh status
        </button>
      </div>
      {status.isError && <p role="alert">{status.error.message}</p>}
      {run.isError && <p role="alert">{run.error.message}</p>}
      {data?.status === 'FAILED' && (
        <p role="alert">{data.error || 'Analysis failed.'}</p>
      )}
      {data?.status === 'PARTIAL' && (
        <p>
          Some files or imports could not be fully analyzed. Counts may be
          incomplete.
        </p>
      )}
      {data && !ready && !data.expired && data.status !== 'FAILED' && (
        <AnalysisProgress data={data} />
      )}
      {data &&
        (data.expired ||
          ['FAILED', 'PARTIAL', 'PENDING'].includes(data.status)) && (
          <button
            className={button}
            disabled={run.isPending}
            onClick={() => run.mutate()}
          >
            {run.isPending
              ? 'Requesting…'
              : data.status === 'PENDING'
                ? 'Start or resume'
                : 'Retry analysis'}
          </button>
        )}
      {ready && (
        <Reports
          key={data.completedAt}
          api={api}
          scope={[...key, data.completedAt]}
          evidence={evidence}
          summary={data.summary || {}}
        />
      )}
    </section>
  )
}

function Reports({ api, scope, summary, evidence }) {
  const [tab, setTab] = useState('summary')
  return (
    <>
      <div className="flex flex-wrap gap-2">
        {tabs.map((name) => (
          <button
            type="button"
            key={name}
            aria-pressed={name === tab}
            className={
              button +
              ' capitalize aria-pressed:bg-blue-100 aria-pressed:text-blue-900'
            }
            onClick={() => setTab(name)}
          >
            {name}
          </button>
        ))}
      </div>
      {tab === 'AI explain' ? (
        <Explain repo={scope[1]} analysis={scope[2]} />
      ) : tab === 'summary' ? (
        <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {[
            'parsed',
            'symbols',
            'relationships',
            'routes',
            'resolved',
            'unresolved',
            'external',
            'assets',
            'unreadable',
            'overLimit',
            'syntaxErrors',
            'excluded',
          ].map((k) => (
            <div key={k} className="rounded-lg bg-slate-50 p-3">
              <dt className="text-sm capitalize text-slate-600">
                {k.replace(/([A-Z])/g, ' $1')}
              </dt>
              <dd className="text-xl font-bold tabular-nums">
                {summary[k] ?? '—'}
              </dd>
            </div>
          ))}
        </dl>
      ) : tab === 'architecture' ? (
        <Suspense fallback={<p role="status">Loading architecture…</p>}>
          <Architecture key={JSON.stringify(scope)} api={api} scope={scope} {...evidence} />
        </Suspense>
      ) : (
        <Report key={tab} api={api} scope={scope} tab={tab} scan={evidence?.scan?.data} />
      )}
    </>
  )
}
// selected analysis tab ka data load karke UI mein dikhata hai.
function Report({ api, scope, tab, scan }) {
  const [search, setSearch] = useState('')
  const trail = useTrail({ view: 'files' })
  const { view } = trail.state
  const [history, setHistory] = useState([])
  const after = history.at(-1)
  const paged = ['symbols', 'relationships'].includes(tab)
  const params = paged
    ? {
        limit: 25,
        ...(after ? { after } : {}),
        ...(search ? { q: search } : {}),
      }
    : tab === 'graph'
      ? { view }
      : {}
  const reportName = tab === 'API flow' ? 'routes' : tab
  const report = useQuery({
    queryKey: [...scope, reportName, params],
    queryFn: ({ signal }) => api.report(reportName, params, signal),
    retry: false,
  })
  const data = report.data
  return (
    <>
      {tab === 'symbols' && (
        <form
          className="flex flex-wrap gap-2"
          onSubmit={(e) => {
            e.preventDefault()
            setSearch(new FormData(e.currentTarget).get('q').trim())
            setHistory([])
          }}
        >
          <input
            className="min-w-0 rounded border px-3 py-1"
            name="q"
            aria-label="Symbol name"
            placeholder="Search symbol names"
            maxLength={100}
          />
          <button className={button}>Search</button>
        </form>
      )}
      {tab === 'graph' && (
        <select
          aria-label="Graph view"
          className={button}
          value={view}
          onChange={(e) => trail.push({ view: e.target.value })}
        >
          <option value="files">File dependencies</option>
          <option value="calls">Function calls</option>
          <option value="inheritance">Inheritance</option>
        </select>
      )}
      {report.isPending && <p role="status">Loading {tab}…</p>}
      {report.isError && (
        <p role="alert">
          {report.error.message}{' '}
          <button className={button} onClick={() => report.refetch()}>
            Retry
          </button>
        </p>
      )}
      {data && (tab === 'API flow' ? (
        <Suspense fallback={<p role="status">Loading API flow…</p>}>
          <ApiFlow key={JSON.stringify(scope)} report={data} api={api} scope={scope} />
        </Suspense>
      ) : tab === 'graph' ? (
        <>
          <Suspense fallback={<p role="status">Loading canvas…</p>}>
            <GraphCanvas revision={scope.at(-1)} key={JSON.stringify([...scope, view])} graph={data} trail={trail} scan={scan} />
          </Suspense>
          <details>
            <summary className="cursor-pointer py-2 font-medium">Relationship list</summary>
            <Rows key={view} data={data} tab={tab} />
          </details>
        </>
      ) : <Rows data={data} tab={tab} />)}
      {paged && (
        <div className="flex items-center gap-3">
          <button
            className={button}
            disabled={!after}
            onClick={() => setHistory(history.slice(0, -1))}
          >
            Previous
          </button>
          Page {history.length + 1}
          <button
            className={button}
            disabled={!data?.nextAfter}
            onClick={() => setHistory([...history, data.nextAfter])}
          >
            Next
          </button>
        </div>
      )}
    </>
  )
}

function Rows({ data, tab }) {
  const [limit, setLimit] = useState(25)
  const graph = tab === 'graph'
  const rows = data.items ?? data.routes ?? data.edges
  const names = graph
    ? new Map(data.nodes.map((n) => [n.id, n.qualifiedName]))
    : null
  return (
    <>
      {graph && (
        <p>
          {data.nodes.length} nodes · {rows.length} links ·{' '}
          {data.cycleGroups.length} cycle groups
        </p>
      )}
      {!rows.length && (
        <p>
          {tab === 'routes'
            ? 'No supported NestJS or Express routes detected.'
            : 'No matching results.'}
        </p>
      )}
      <ul className="max-h-80 divide-y divide-slate-100 overflow-auto break-all font-mono text-sm">
        {rows.slice(0, limit).map((r, i) => (
          <li key={r.id ?? i} className="py-2">
            {tab === 'symbols' && (
              <>
                {r.kind} · {r.qualifiedName} · line {r.startLine}
              </>
            )}
            {tab === 'relationships' && (
              <>
                {r.sourceId} → {r.targetName || r.targetId || 'Unknown'} ·{' '}
                {r.kind} · {r.resolution}
              </>
            )}
            {tab === 'routes' && (
              <details>
                <summary>
                  {r.method} {r.path ?? '(dynamic)'} · {r.handler}
                </summary>
                {r.file} · line {r.line}
                <p>
                  Direct calls ·{' '}
                  {data.callsByHandler[r.handlerId]
                    ?.map((c) => c.target?.qualifiedName || c.targetName)
                    .join(', ') || 'None recorded'}
                </p>
              </details>
            )}
            {graph && (
              <>
                {names.get(r.source)} → {names.get(r.target)} · {r.kind} ×{' '}
                {r.count}
              </>
            )}
          </li>
        ))}
      </ul>
      {rows.length > limit && (
        <button className={button} onClick={() => setLimit(limit + 25)}>
          Show more
        </button>
      )}
    </>
  )
}