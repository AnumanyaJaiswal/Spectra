export const MAX_QUESTION = 500
export const MAX_TURNS = 10

const notices = {
  analysis_pending: 'Static analysis is still running. Ask again when it completes.',
  analysis_failed: 'Static analysis failed. Retry the analysis, then ask again.',
  no_match: 'No matching code found. Try a file, function or route name.',
  insufficient_evidence: 'Not enough evidence in the code to answer this.',
  source_unavailable: 'Source code could not be loaded. Please retry.',
}

export const notice = (status) => notices[status] || 'No answer available.'

export const retryable = (status) =>
  status === 'analysis_pending' || status === 'source_unavailable'

export const citationTarget = (repositoryId, result, citation) => ({
  repositoryId,
  analysisId: result.analysisId,
  commitSha: result.commitSha,
  fileId: citation.fileId,
  path: citation.path,
  start: citation.startLine,
  end: citation.endLine,
  kind: 'Citation',
})

export const addTurn = (turns, turn) => [...turns, turn].slice(-MAX_TURNS)