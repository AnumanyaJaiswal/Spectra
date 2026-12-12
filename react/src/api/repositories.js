import { ApiError, apiRequest } from './client'

function repositoryPath(repoId) {
  return `/repositories/${encodeURIComponent(repoId)}`
}

function snapshotQuery(analysisId) {
  return new URLSearchParams({ analysisId }).toString()
}

export function importRepository(url) {
  return apiRequest('/repositories/import', {
    method: 'POST',
    body: { url },
  })
}

export function getOverview(repoId, analysisId, signal) {
  return apiRequest(
    `${repositoryPath(repoId)}?${snapshotQuery(analysisId)}`,
    { signal },
  )
}

export function getTree(repoId, analysisId, signal) {
  return apiRequest(
    `${repositoryPath(repoId)}/tree?${snapshotQuery(analysisId)}`,
    { signal },
  )
}

export function getFile(repoId, analysisId, fileId, signal) {
  return apiRequest(
    `${repositoryPath(repoId)}/files/${encodeURIComponent(fileId)}?${snapshotQuery(analysisId)}`,
    { signal },
  )
}

export async function loadScan(repoId, analysisId, signal) {
  const path =
    `${repositoryPath(repoId)}/analyses/${encodeURIComponent(analysisId)}/scan`

  try {
    return await apiRequest(path, { signal })
  } catch (error) {
    const needsFirstScan =
      error instanceof ApiError &&
      error.status === 404 &&
      error.message === 'Run the scan first.'

    if (!needsFirstScan) throw error

    return apiRequest(path, { method: 'POST', signal })
  }
}