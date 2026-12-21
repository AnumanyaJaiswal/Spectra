export function definition(graph, node) {
  const file = node.kind === 'FILE'
  return {
    repositoryId: graph.repositoryId, analysisId: graph.analysisId, commitSha: graph.commitSha,
    fileId: node.fileId, path: node.filePath,
    kind: file ? 'File' : 'Definition',
    start: file ? 1 : node.startLine,
    end: file ? 1 : node.endLine ?? node.startLine,
  }
}

export function site(graph, caller, edge, line) {
  if (caller.id !== edge.source || !edge.lines?.includes(line)) return null
  return { ...definition(graph, caller), kind: edge.kind === 'CALLS' ? 'Call site' : 'Reference',
    start: line, end: line }
}

export function validRange(start, end, limit = Number.MAX_SAFE_INTEGER) {
  return Number.isSafeInteger(start) && start > 0 && Number.isSafeInteger(end) &&
    end >= start && end <= limit
}

export function resolveJump(target, repoId, analysisId, tree, commitSha) {
  if (!target || target.repositoryId !== repoId || target.analysisId !== analysisId ||
      tree.analysisId !== analysisId || tree.commitSha !== commitSha ||
      (target.commitSha && target.commitSha !== commitSha))
    return { error: 'Snapshot changed. Refresh the analysis before opening code.' }
  const file = tree.entries.find(f => target.fileId ? f.id === target.fileId : f.path === target.path)
  if (!file || (target.path && target.path !== file.path))
    return { error: 'Source file missing from this snapshot.' }
  if (file.type !== 'blob' || file.skipReason)
    return { error: 'Preview unavailable · ' + (file.skipReason || file.type) }
  if (!validRange(target.start, target.end))
    return { error: 'No valid source range was recorded.' }
  return { file }
}

export function reveal(editor, target) {
  const model = editor.getModel()
  if (!model || !validRange(target.start, target.end, model.getLineCount())) return false
  const range = { startLineNumber: target.start, startColumn: 1,
    endLineNumber: target.end, endColumn: model.getLineMaxColumn(target.end) }
  editor.setSelection(range)
  editor.revealLineInCenter(target.start, 1)
  editor.focus()
  return true
}
