import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useMutation } from '@tanstack/react-query'
import { importRepository } from '../api/repositories'

export default function HomePage() {
  const [url, setUrl] = useState('')
  const navigate = useNavigate()

  const importer = useMutation({
    mutationFn: importRepository,
    onSuccess: ({ repositoryId, analysisId }) => {
      navigate(`/repositories/${repositoryId}/analyses/${analysisId}`)
    },
  })

  function handleSubmit(event) {
    event.preventDefault()
    if (!importer.isPending) importer.mutate(url.trim())
  }

  return (
    <main className="mx-auto max-w-2xl px-5 py-20">
      <h1 className="text-3xl font-bold">Spectra</h1>
      <p className="mt-2 text-slate-600">Explore a GitHub repository.</p>

      <form onSubmit={handleSubmit} className="mt-8 space-y-3">
        <label htmlFor="url" className="block font-medium">Repository URL</label>
        <input
          id="url"
          type="url"
          required
          value={url}
          onChange={(event) => {
            setUrl(event.target.value)
            if (importer.isError) importer.reset()
          }}
          placeholder="https://github.com/owner/repository"
          className="w-full rounded-lg border bg-white px-3 py-2"
        />
        <button
          disabled={importer.isPending}
          className="rounded-lg bg-slate-900 px-4 py-2 text-white disabled:opacity-60"
        >
          {importer.isPending ? 'Opening repository…' : 'Open repository'}
        </button>
        {importer.isError && <p role="alert">{importer.error.message}</p>}
      </form>
    </main>
  )
}