const stages = {
  queued: 'Waiting for a worker',
  retry: 'Retry scheduled',
  manifest: 'Reading packages and dependencies',
  source: 'Loading source files',
  parser: 'Parsing code and resolving links',
  database: 'Saving the graph',
}

export default function AnalysisProgress({ data }) {
  const { stage, percent, attempt } = data.progress || {}
  const value = Number.isFinite(percent) ? Math.max(0, Math.min(100, percent)) : undefined
  return (
    <section aria-label="Analysis progress" className="rounded-lg bg-slate-50 p-4 text-sm">
      <div className="flex flex-wrap justify-between gap-2">
        <strong role="status">{stages[stage] || 'Preparing analysis'}</strong>
        <span className="text-slate-600">
          {data.queue === 'bullmq' ? 'Background worker' : 'Local analysis'}
          {attempt > 1 && ' · Attempt ' + attempt}
          {value !== undefined && ' · ~' + value + '%'}
        </span>
      </div>
      <progress aria-label="Estimated progress" max={100} value={value}
        className="my-2 block h-2 w-full accent-blue-600" />
      <p className="text-slate-600">
        {stage === 'retry' && data.error ? data.error + ' ' : ''}
        You can browse files while analysis runs.
      </p>
    </section>
  )
}
