import { useQueries } from '@tanstack/react-query'
import { getFile } from '../../api/repositories'
import { anonymous, callbackName } from './utils/callback.js'

let active = 0
const waiting = []
async function readSource(graph, fileId, signal) {
  if (active >= 4) await new Promise(resolve => waiting.push(resolve))
  active++
  try {
    signal.throwIfAborted()
    return await getFile(graph.repositoryId, graph.analysisId, fileId, signal)
  } finally {
    active--
    waiting.shift()?.()
  }
}

const lines = file => file.content?.split(/\r?\n/)
export function useFocusedNames(base, focus, graph) {
  const callbacks = focus ? base.nodes.filter(n => anonymous(n.data)) : []
  const ids = [...new Set(callbacks.map(n => n.data.fileId).filter(Boolean))]
  const sources = useQueries({ queries: ids.map(fileId => ({
    queryKey: ['file', graph.repositoryId, graph.analysisId, fileId],
    queryFn: ({ signal }) => readSource(graph, fileId, signal),
    select: lines, staleTime: 300000, retry: false,
  })) })
  const names = new Map()
  if (!callbacks.length) return { model: base, names }
  const byFile = new Map(ids.map((id,i) => [id,sources[i].data]))
  for (const n of callbacks) names.set(n.id, callbackName(n.data, byFile.get(n.data.fileId)))
  const nodes = base.nodes.map(n => names.has(n.id) ? {
    ...n, data: { ...n.data, label: names.get(n.id), context: names.get(n.id) },
  } : n)
  return { model: { ...base, nodes }, names }
}
