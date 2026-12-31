import { useEffect, useRef, useState } from 'react'
import { apiRequest } from '../../api/client'
import { MAX_QUESTION, addTurn, citationTarget, notice, retryable } from './chat'

const button = 'rounded border border-slate-300 bg-white px-3 py-2 disabled:opacity-50'

export default function ChatPanel({ repoId, analysisId, onCitation }) {
  const [question, setQuestion] = useState('')
  const [turns, setTurns] = useState([])
  const [pending, setPending] = useState(null)
  const [failed, setFailed] = useState(null)
  const request = useRef(null)
  const nextId = useRef(0)
  // Server memory key. It lives only in this component.
  const conversation = useRef(null)

  // Leaving the snapshot cancels the request, so a late answer is never shown.
  useEffect(() => () => request.current?.abort(), [])

  async function ask(text) {
    const value = text.trim()
    if (!value || request.current) return
    const controller = new AbortController()
    request.current = controller
    setPending(value)
    setFailed(null)
    setQuestion('')
    try {
      const result = await apiRequest(
        `/repositories/${encodeURIComponent(repoId)}/analyses/${encodeURIComponent(analysisId)}/chat`,
        { method: 'POST', body: { question: value, ...(conversation.current && { conversationId: conversation.current }) }, signal: controller.signal },
      )
      if (controller.signal.aborted) return
      if (result.analysisId !== analysisId) throw new Error('Answer belongs to another snapshot.')
      if (result.conversationId) conversation.current = result.conversationId
      else if (result.memory === 'expired') conversation.current = null
      setTurns((old) => addTurn(old, { id: ++nextId.current, question: value, result }))
    } catch (error) {
      if (!controller.signal.aborted) setFailed({ question: value, message: error.message })
    } finally {
      if (request.current === controller) {
        request.current = null
        setPending(null)
      }
    }
  }

  function cancel() {
    request.current?.abort()
    request.current = null
    setQuestion(pending)
    setPending(null)
  }

  function submit(event) {
    event.preventDefault()
    ask(question)
  }

  return (
    <section className="space-y-4 rounded-lg border border-slate-200 bg-white p-5 text-sm">
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="mr-auto text-lg font-bold">Ask this repository</h2>
        {turns.length > 0 && (
          <button type="button" className={button} onClick={() => { conversation.current = null; setTurns([]) }}>Clear chat</button>
        )}
      </div>

      {!turns.length && !pending && !failed && (
        <p className="text-slate-600">
          Ask about a file, function or route. Follow-up questions work for 30 minutes.
        </p>
      )}

      <ol className="space-y-4" aria-live="polite">
        {turns.map(({ id, question: asked, result }) => (
          <li key={id} className="space-y-2">
            <p className="wrap-break-word rounded bg-blue-50 p-3 font-semibold">{asked}</p>
            {result.status !== 'answered' ? (
              <p>
                {notice(result.status)}{' '}
                {retryable(result.status) && (
                  <button type="button" className="underline" disabled={!!pending} onClick={() => ask(asked)}>
                    Retry
                  </button>
                )}
              </p>
            ) : (
              result.sections.map((section, index) => (
                <div key={index} className="space-y-1">
                  <p className="whitespace-pre-wrap wrap-break-word">{section.text}</p>
                  <div className="flex flex-wrap gap-2">
                    {section.citations.map((citation) => (
                      <button
                        type="button"
                        key={citation.id}
                        className="max-w-full break-all rounded border bg-slate-50 px-2 py-1 font-mono text-xs text-blue-700"
                        onClick={(event) =>
                          onCitation(citationTarget(repoId, result, citation), event.currentTarget)
                        }
                      >
                        {citation.path}:{citation.startLine}-{citation.endLine}
                      </button>
                    ))}
                  </div>
                </div>
              ))
            )}
            {result.memory === 'expired' && (
              <p className="text-amber-700">Earlier context expired, so this was answered on its own.</p>
            )}
            {result.partialAnalysis && (
              <p className="text-amber-700">Analysis is partial, so this may be incomplete.</p>
            )}
            {result.provider && (
              <p className="text-xs text-slate-500">
                {result.provider} · {result.model}. Check the cited code.
              </p>
            )}
          </li>
        ))}
      </ol>

      {pending && (
        <div role="status" className="flex flex-wrap items-center gap-3">
          <p className="min-w-0 wrap-break-word">Finding code for “{pending}”…</p>
          <button type="button" className={button} onClick={cancel}>Cancel</button>
        </div>
      )}
      {failed && (
        <div role="alert" className="rounded border border-red-200 bg-red-50 p-3">
          <p>{failed.message}</p>
          <button type="button" className="mt-1 underline" onClick={() => ask(failed.question)}>Retry</button>
        </div>
      )}

      <form onSubmit={submit} className="flex flex-wrap items-end gap-2">
        <textarea
          aria-label="Question"
          className="min-w-0 flex-1 basis-60 rounded border border-slate-300 p-2"
          rows={2}
          maxLength={MAX_QUESTION}
          placeholder="Where is a repository import queued?"
          value={question}
          onChange={(event) => setQuestion(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) submit(event)
          }}
        />
        <button type="submit" className={button} disabled={!!pending || !question.trim()}>Ask</button>
      </form>
    </section>
  )
}