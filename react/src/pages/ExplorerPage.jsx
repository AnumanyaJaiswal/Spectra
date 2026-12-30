import { SourceContext } from '../features/graphs/sourceContext'
import { resolveJump } from '../features/graphs/utils/sourceJump'
import AnalysisPanel from '../components/AnalysisPanel'
import { useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { getOverview, getTree, loadScan } from '../api/repositories'
import FileExplorer from '../components/FileExplorer'
import CodeViewer from '../components/CodeViewer'
import ChatPanel from '../features/chat/ChatPanel'

function RequestError({ query }) {
  return (
    <div role="alert" className="rounded border border-red-200 bg-red-50 p-3">
      <p>{query.error.message}</p>
      <button className="mt-1 underline" onClick={() => query.refetch()}>
        Retry
      </button>
    </div>
  )
}

function uniqueNames(values) {
  return [...new Set(values.filter(Boolean))].join(', ') || 'None detected'
}

export default function ExplorerPage({ repoId, analysisId }) {
  return <Snapshot key={JSON.stringify([repoId, analysisId])} {...{ repoId, analysisId }} />
}

function Snapshot({ repoId, analysisId }) {
  const viewer = useRef(null)
  const analysis = useRef(null)
  const chat = useRef(null)
  const origin = useRef(null)
  const [jump, setJump] = useState(null)
  const [selectedFile, setSelectedFile] = useState(null)

  const overview = useQuery({
    queryKey: ['overview', repoId, analysisId],
    queryFn: ({ signal }) => getOverview(repoId, analysisId, signal),
  })

  const tree = useQuery({
    queryKey: ['tree', repoId, analysisId],
    queryFn: ({ signal }) => getTree(repoId, analysisId, signal),
  })

  const scan = useQuery({
    queryKey: ['scan', repoId, analysisId],
    queryFn: ({ signal }) => loadScan(repoId, analysisId, signal),
    enabled: overview.isSuccess,
    staleTime: Infinity,
  })

  const repo = overview.data?.repository
  const entries = tree.data?.entries || []
  const packages = scan.data?.report.packages || []

  const languageBytes = overview.data?.analysis?.languages
  const detectedLanguages = languageBytes && Object.keys(languageBytes).length
    ? Object.entries(languageBytes)
        .sort(([, left], [, right]) => right - left)
        .map(([language]) => language)
    : packages.map((pkg) => pkg.language)
  const languages = uniqueNames(detectedLanguages)
  const frameworks = uniqueNames(
    packages.flatMap((pkg) => pkg.frameworks.map((framework) => framework.name)),
  )
  const commitSha = overview.data?.analysis?.commitSha
  function openSource(target, button) {
    const result = tree.isSuccess ? resolveJump(target, repoId, analysisId, tree.data, commitSha)
      : { error: tree.isPending ? 'File tree is loading. Try again shortly.' : 'File tree unavailable. Retry the file tree.' }
    origin.current = button || document.activeElement
    setJump({ ...target, error: result.error })
    setSelectedFile(result.file || null)
    requestAnimationFrame(() => {
      viewer.current?.focus({ preventScroll: true })
      viewer.current?.scrollIntoView({ block: 'start' })
    })
  }
  function back() {
    const target = jump?.kind === 'Citation'
      ? chat.current
      : origin.current?.isConnected ? origin.current : analysis.current
    target?.focus({ preventScroll: true })
    target?.scrollIntoView({ block: jump?.kind === 'Citation' ? 'start' : 'center' })
  }
  function openFile(file, line = 1, kind = 'File', button) {
    openSource({ repositoryId: repoId, analysisId, fileId: file.id, path: file.path,
      start: line, end: line, kind }, button)
  }
  const fileCount = entries.filter((entry) => entry.type === 'blob').length

  return (
    <main className="mx-auto max-w-screen-2xl space-y-4 p-4 lg:p-7">
      <Link to="/" className="text-sm text-blue-700">← Open another repository</Link>

      <header className="space-y-3 rounded-lg border bg-white p-5">
        {overview.isPending && <p>Loading repository…</p>}
        {overview.isError && <RequestError query={overview} />}
        {repo && (
          <>
            <h1 className="break-all text-2xl font-bold">{repo.owner}/{repo.name}</h1>
            {repo.description && <p className="text-slate-600">{repo.description}</p>}
            <p className="break-all font-mono text-xs">
              {overview.data.analysis.branch} · {overview.data.analysis.commitSha.slice(0, 8)}
            </p>
          </>
        )}

        {tree.isSuccess && <p><strong>Files</strong> · {fileCount}</p>}

        {overview.isSuccess && scan.isPending && <p>Loading scanner report…</p>}
        {scan.isError && <RequestError query={scan} />}
        {scan.isSuccess && (
          <div className="flex flex-wrap gap-x-8 gap-y-1">
            <p><strong>Languages</strong> · {languages}</p>
            <p><strong>Frameworks</strong> · {frameworks}</p>
          </div>
        )}
      </header>
      {overview.isSuccess && <div ref={analysis} tabIndex={-1}>
        <SourceContext.Provider value={openSource}>
          <AnalysisPanel repoId={repoId} analysisId={analysisId} evidence={{ scan, entries, openFile }} />
        </SourceContext.Provider>
      </div>}

      <div className="grid items-start gap-4 md:grid-cols-[minmax(220px,30%)_minmax(0,1fr)]">
        <div className="min-w-0 space-y-4">
          {tree.isPending && <p>Loading file tree…</p>}
          {tree.isError && <RequestError query={tree} />}
          {tree.isSuccess && (
            <FileExplorer
              entries={entries}
              selectedId={selectedFile?.id}
              onSelect={file => { setJump(null); setSelectedFile(file) }}
            />
          )}
        </div>

        <div ref={viewer} tabIndex={-1} className="min-w-0">
          {jump && <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-100 p-3 text-sm">
            <button className="rounded border bg-white px-3 py-2" onClick={back}>← {jump.kind === 'Citation' ? 'Back to chat' : 'Back to graph'}</button>
            {!jump.error && <strong>{jump.kind} · L{jump.start}{jump.end !== jump.start && '–' + jump.end}</strong>}
          </div>}
          {jump?.error ? <p role="alert">{jump.error}</p> :
            <CodeViewer {...{ repoId, analysisId, commitSha, jump }} file={selectedFile} />}
        </div>
      </div>
      {overview.isSuccess && (
        <div ref={chat} tabIndex={-1}>
          <ChatPanel repoId={repoId} analysisId={analysisId} onCitation={openSource} />
        </div>
      )}
    </main>
  )
}