import { useQuery } from '@tanstack/react-query'
import { staticApi } from '../../api/analysis'

export function Unresolved({ graph, id, revision }) {
  const params = { sourceId: id, kind: 'CALLS', resolution: 'UNRESOLVED', limit: 100 }
  const report = useQuery({
    queryKey: ['focus-relationships', graph.repositoryId, graph.analysisId, graph.commitSha, revision, params],
    queryFn: ({ signal }) => staticApi(graph.repositoryId, graph.analysisId).report('relationships', params, signal),
    retry: false,
  })
  if (report.isError) return <p className="sg-info">Unresolved call details unavailable.</p>
  if (!report.data?.items.length || report.data.analysisId !== graph.analysisId) return null
  return <details className="sg-unresolved">
    <summary>Unconfirmed targets · {report.data.items.length}{report.data.nextAfter ? '+' : ''}</summary>
    {report.data.items.map(r => <p key={r.id}>{r.targetName || 'Dynamic call'} · Line {r.line ?? '—'}</p>)}
  </details>
}
