import { apiRequest } from './client'

export function staticApi(repoId, analysisId) {
  const base =
    '/repositories/' +
    encodeURIComponent(repoId) +
    '/analyses/' +
    encodeURIComponent(analysisId) +
    '/static'
  return {
    status: (signal) => apiRequest(base, { signal }),
    start: () => apiRequest(base, { method: 'POST' }),
    report: (name, params, signal) =>
      apiRequest(base + '/' + name + '?' + new URLSearchParams(params), {
        signal,
      }),
  }
}