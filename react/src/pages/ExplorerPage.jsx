import AnalysisPanel from '../components/AnalysisPanel'
import { useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { getOverview, getTree, loadScan } from '../api/repositories'
import FileExplorer from '../components/FileExplorer'
import CodeViewer from '../components/CodeViewer'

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
  const viewer = useRef(null)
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
      {overview.isSuccess && <AnalysisPanel repoId={repoId} analysisId={analysisId}
        evidence={{ scan, entries, openFile(file) {
          setSelectedFile(file)
          viewer.current?.scrollIntoView({ block: 'start' })
        } }} />}

      <div className="grid items-start gap-4 md:grid-cols-[minmax(220px,30%)_minmax(0,1fr)]">
        {tree.isPending && <p>Loading file tree…</p>}
        {tree.isError && <RequestError query={tree} />}
        {tree.isSuccess && (
          <FileExplorer
            entries={entries}
            selectedId={selectedFile?.id}
            onSelect={setSelectedFile}
          />
        )}

        <div ref={viewer} className="min-w-0"><CodeViewer repoId={repoId} analysisId={analysisId} file={selectedFile} /></div>
      </div>
    </main>
  )
}