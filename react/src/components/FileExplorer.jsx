import { useMemo, useState } from 'react'

function filename(path) {
  return path.split('/').at(-1)
}

function groupByParent(entries) {
  const groups = new Map()

  for (const entry of entries) {
    const separator = entry.path.lastIndexOf('/')
    const parent = separator === -1 ? '' : entry.path.slice(0, separator)

    if (!groups.has(parent)) groups.set(parent, [])
    groups.get(parent).push(entry)
  }

  for (const children of groups.values()) {
    children.sort((a, b) => {
      const folderOrder = Number(b.type === 'tree') - Number(a.type === 'tree')
      return folderOrder || filename(a.path).localeCompare(filename(b.path))
    })
  }

  return groups
}

export default function FileExplorer({ entries, selectedId, onSelect }) {
  const [search, setSearch] = useState('')
  const groups = useMemo(() => groupByParent(entries), [entries])
  const term = search.trim().toLowerCase()

  function fileButton(entry, showPath = false) {
    return (
      <button
        type="button"
        title={entry.path}
        aria-pressed={entry.id === selectedId}
        onClick={() => onSelect(entry)}
        className={`block w-full break-all rounded px-2 py-1 text-left text-sm
          ${entry.id === selectedId ? 'bg-blue-100 text-blue-900' : 'hover:bg-slate-100'}`}
      >
        {showPath ? entry.path : filename(entry.path)}
      </button>
    )
  }

  function renderFolder(parent) {
    return (
      <ul className={parent ? 'ml-3 border-l pl-2' : ''}>
        {(groups.get(parent) || []).map((entry) => (
          <li key={entry.id}>
            {entry.type === 'tree' ? (
              <details>
                <summary className="break-all py-1 text-sm font-medium">
                  {filename(entry.path)}
                </summary>
                {renderFolder(entry.path)}
              </details>
            ) : fileButton(entry)}
          </li>
        ))}
      </ul>
    )
  }

  const matches = term
    ? entries.filter((entry) =>
        entry.type !== 'tree' && filename(entry.path).toLowerCase().includes(term))
    : []

  return (
    <aside className="min-w-0 rounded-lg border bg-white p-4">
      <h2 className="font-semibold">File explorer</h2>
      <input
        aria-label="Search files by name"
        placeholder="Search files by name"
        value={search}
        onChange={(event) => setSearch(event.target.value)}
        className="my-3 w-full rounded border px-2 py-1.5 text-sm"
      />

      <nav aria-label="Repository files" className="max-h-[65vh] overflow-auto">
        {term ? (
          matches.length ? (
            <ul>
              {matches.map((entry) => (
                <li key={entry.id}>{fileButton(entry, true)}</li>
              ))}
            </ul>
          ) : <p className="text-sm">No matching files.</p>
        ) : renderFolder('')}
      </nav>
    </aside>
  )
}