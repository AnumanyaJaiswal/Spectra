import { useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { apiRequest } from '../api/client'
import { getTree } from '../api/repositories'

export default function Explain({ repo, analysis }) {
  const [scope, setScope] = useState('project')
  const [level, setLevel] = useState('BEGINNER')
  const [file, setFile] = useState('')
  const [symbol, setSymbol] = useState('')
  const endpoint = '/repositories/' + repo + '/analyses/' + analysis + '/ai/'
  const provider = useQuery({
    queryKey: ['ai-provider', repo, analysis],
    staleTime: 0,
    refetchOnMount: 'always',
    queryFn: ({ signal }) => apiRequest(endpoint + 'provider', { signal }),
  })
  const active = provider.data
  const tree = useQuery({
    queryKey: ['ai-tree', repo, analysis],
    enabled: scope !== 'project',
    queryFn: ({ signal }) => getTree(repo, analysis, signal),
  })
  const functions = useQuery({
    queryKey: ['ai-functions', repo, analysis, file],
    enabled: scope === 'function' && !!file,
    queryFn: ({ signal }) =>
      apiRequest(endpoint + 'functions/' + file, { signal }),
  })
  const run = useMutation({
    retry: false,
    onSettled: () => {
      void provider.refetch()
    },
    mutationFn: (body) =>
      apiRequest(endpoint + 'explain', { method: 'POST', body }),
  })
  const id = scope === 'function' ? symbol : file
  const answer = run.data?.result
  const choices = tree.data?.entries.filter((f) =>
    scope === 'folder' ? f.type === 'tree' : f.type === 'blob' && !f.skipReason,
  )
  const error =
    provider.error ||
    run.error ||
    (scope !== 'project' && tree.error) ||
    (scope === 'function' && functions.error)
  const control =
    'rounded-md border border-slate-300 bg-white px-3 py-2 max-w-full'
  return (
    <div className="space-y-4 text-sm text-slate-800">
      <fieldset
        disabled={
          run.isPending || !active || provider.isFetching || provider.isError
        }
        className="flex flex-wrap gap-2"
      >
        <select
          aria-label="Scope"
          className={control}
          value={scope}
          onChange={(e) => {
            setScope(e.target.value)
            setFile('')
            setSymbol('')
            run.reset()
          }}
        >
          {['project', 'folder', 'file', 'function'].map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>
        <select
          aria-label="Depth"
          className={control}
          value={level}
          onChange={(e) => {
            setLevel(e.target.value)
            run.reset()
          }}
        >
          <option value="BEGINNER">Beginner</option>
          <option value="ADVANCED">Advanced</option>
        </select>
        {scope !== 'project' && (
          <select
            className={control}
            aria-label="Path"
            value={file}
            onChange={(e) => {
              setFile(e.target.value)
              setSymbol('')
              run.reset()
            }}
          >
            <option value="">
              {tree.isLoading ? 'Loading…' : 'Select a path'}
            </option>
            {choices?.map((f) => (
              <option key={f.id} value={f.id}>
                {f.path}
              </option>
            ))}
          </select>
        )}
        {scope === 'function' && file && (
          <select
            className={control}
            aria-label="Function"
            value={symbol}
            onChange={(e) => {
              setSymbol(e.target.value)
              run.reset()
            }}
          >
            <option value="">
              {functions.isLoading
                ? 'Loading…'
                : functions.data?.length
                  ? 'Select a function'
                  : 'No parsed functions'}
            </option>
            {functions.data?.map((f) => (
              <option key={f.id} value={f.id}>
                {f.qualifiedName} · L{f.startLine}
              </option>
            ))}
          </select>
        )}
        <button
          type="button"
          className="rounded-md bg-blue-700 px-4 py-2 text-white disabled:opacity-50"
          disabled={scope !== 'project' && !id}
          onClick={() =>
            run.mutate({
              scope,
              level,
              id: id || undefined,
              expectedEngine: active.expectedEngine,
            })
          }
        >
          {run.isPending ? 'Explaining…' : 'Explain'}
        </button>
      </fieldset>
      {provider.isLoading && <p role="status">Checking AI provider…</p>}
      {active && (
        <div className="space-y-1 text-xs text-slate-600">
          <strong>
            {active.provider} · {active.model}
          </strong>
          <p>
            On a cache miss, Spectra sends source excerpts and analysis facts to{' '}
            {active.provider}
            {active.backup && (
              <>
                {' '}
                and may retry with {active.backup.provider} (
                {active.backup.model}) on quota, temporary outage or timeout
              </>
            )}
            . Only submit code you can share. Answers are saved with this
            snapshot.
          </p>
          {active.cooldowns
            ?.filter((c) => c.retryAt && Date.parse(c.retryAt) > Date.now())
            .map((c) => (
              <p key={c.provider}>
                {c.provider} can retry after{' '}
                {new Date(c.retryAt).toLocaleString()} on an uncached request.
              </p>
            ))}
          {active.provider === 'gemini' && (
            <p>
              Free-tier inputs may be used to improve Google products. Avoid
              confidential code. Billing depends on the configured Google
              project.
            </p>
          )}
        </div>
      )}
      {error && (
        <p role="alert" className="text-red-700">
          {error.message}
        </p>
      )}
      {answer && (
        <article className="space-y-3 break-words rounded-lg bg-slate-50 p-4 leading-6">
          <small>
            {answer.provider && (
              <>
                {answer.provider} · {answer.model} ·{' '}
              </>
            )}
            {run.data.cached ? 'Saved explanation' : 'Generated now'} · Based on{' '}
            {answer.coverage.length} source excerpts · Verify against the code
          </small>
          <h3 className="text-lg font-semibold">{answer.purpose}</h3>
          <p className="whitespace-pre-wrap">{answer.simpleExplanation}</p>
          <h4 className="font-semibold">Responsibilities</h4>
          <ul className="list-disc pl-5">
            {answer.responsibilities.map((r, i) => (
              <li key={i}>{r}</li>
            ))}
          </ul>
          {answer.functions.map((f, i) => (
            <p key={i}>
              <code>{f.name}</code> — {f.explanation}
            </p>
          ))}
          <h4 className="font-semibold">Suggested reading order</h4>
          <ol className="list-decimal pl-5">
            {answer.readingOrder.map((r, i) => (
              <li key={i}>
                <code>{r.path}</code> — {r.reason}
              </li>
            ))}
          </ol>
          <h4 className="font-semibold">Source references</h4>
          {answer.references.map((r, i) => (
            <p key={i}>
              <a
                className="text-blue-700 underline"
                target="_blank"
                rel="noreferrer"
                href={
                  'https://github.com/' +
                  [
                    answer.owner,
                    answer.repo,
                    'blob',
                    answer.commit,
                    ...r.path.split('/'),
                  ]
                    .map(encodeURIComponent)
                    .join('/') +
                  '#L' +
                  r.line
                }
              >
                {r.path} · L{r.line}
              </a>{' '}
              — {r.reason}
            </p>
          ))}
          <details>
            <summary>Excerpts used</summary>
            {answer.coverage.map((f) => (
              <div key={f.path}>
                {f.path} · L{f.start}–{f.end}
              </div>
            ))}
          </details>
        </article>
      )}
    </div>
  )
}
