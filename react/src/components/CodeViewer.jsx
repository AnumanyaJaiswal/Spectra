import { useEffect, useRef } from 'react'
import { reveal, validRange } from '../features/graphs/utils/sourceJump'
import Editor from '@monaco-editor/react'
import { useQuery } from '@tanstack/react-query'
import { getFile } from '../api/repositories'

const languages = {
  js: 'javascript', jsx: 'javascript', mjs: 'javascript', cjs: 'javascript',
  ts: 'typescript', tsx: 'typescript', json: 'json', md: 'markdown',
  css: 'css', html: 'html', yml: 'yaml', yaml: 'yaml', py: 'python',
  java: 'java', c: 'c', cpp: 'cpp', hpp: 'cpp', cs: 'csharp',
  go: 'go', rs: 'rust', sh: 'shell', xml: 'xml', sql: 'sql',
}

function languageFor(path) {
  const name = path.split('/').at(-1).toLowerCase()
  if (name === 'dockerfile') return 'dockerfile'
  return languages[name.split('.').at(-1)] || 'plaintext'
}

export default function CodeViewer({ repoId, analysisId, file, commitSha, jump }) {
  const editor = useRef(null)
  useEffect(() => {
    if (jump && editor.current) reveal(editor.current, jump)
  }, [jump])
  function mounted(instance) {
    editor.current = instance
    instance.onDidDispose(() => {
      if (editor.current === instance) editor.current = null
    })
    if (jump) reveal(instance, jump)
  }
  const canPreview = file?.type === 'blob' && !file.skipReason

  const source = useQuery({
    queryKey: ['file', repoId, analysisId, file?.id],
    queryFn: ({ signal }) => getFile(repoId, analysisId, file.id, signal),
    enabled: Boolean(canPreview),
  })

  function renderContent() {
    if (!file) return <p>Select a file to view its code.</p>

    if (!canPreview) {
      return <p>Preview unavailable for this entry ({file.skipReason || file.type}).</p>
    }

    if (source.isPending) return <p>Loading file…</p>

    if (source.isError) {
      return (
        <div role="alert">
          <p>{source.error.message}</p>
          {source.error.status !== 422 && (
            <button onClick={() => source.refetch()} className="mt-2 underline">
              Retry opening file
            </button>
          )}
        </div>
      )
    }

    if (source.data.id !== file.id || source.data.path !== file.path ||
        (commitSha && source.data.commitSha !== commitSha))
      return <p role="alert">File does not match this snapshot.</p>
    if (typeof source.data.content !== 'string') return <p role="alert">Text preview unavailable.</p>
    if (source.data.content === '') return <p>This file is empty.</p>

    if (jump && !validRange(jump.start, jump.end, source.data.content.split(/\r\n|\r|\n/).length))
      return <p role="alert">Recorded range exceeds this file. Check the snapshot.</p>

    return (
      <Editor
        key={file.id}
        onMount={mounted}
        height="60vh"
        path={`${analysisId}/${file.path}`}
        language={languageFor(file.path)}
        value={source.data.content}
        theme="vs-dark"
        loading="Loading editor…"
        options={{
          readOnly: true,
          domReadOnly: true,
          minimap: { enabled: false },
          scrollBeyondLastLine: false,
          automaticLayout: true,
          fontSize: 14,
        }}
      />
    )
  }

  return (
    <section className="min-w-0 rounded-lg border bg-white">
      <h2 className="break-all border-b px-4 py-3 font-mono text-sm">
        {file?.path || 'Source code'}
      </h2>
      <div className="p-3">{renderContent()}</div>
    </section>
  )
}