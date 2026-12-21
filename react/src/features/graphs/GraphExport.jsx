import { useState } from 'react'
import { mermaid, rasterSize, svg } from './utils/exportGraph'

async function makeFile(format, nodes, edges, partial) {
  if (format === 'mmd')
    return new Blob([mermaid(nodes, edges, partial)], { type: 'text/plain;charset=utf-8' })
  const picture = svg(nodes, edges, partial)
  const blob = new Blob([picture.text], { type: 'image/svg+xml;charset=utf-8' })
  if (format === 'svg') return blob
  const url = URL.createObjectURL(blob)
  try {
    const img = new Image()
    img.src = url
    await img.decode()
    const canvas = document.createElement('canvas')
    const [width, height] = rasterSize(picture.width, picture.height)
    canvas.width = width
    canvas.height = height
    canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height)
    return await new Promise((resolve, reject) =>
      canvas.toBlob((b) => (b ? resolve(b) : reject(Error('PNG unavailable'))), 'image/png'),
    )
  } finally {
    URL.revokeObjectURL(url)
  }
}

export default function GraphExport({ nodes, edges, partial }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function save(format) {
    setBusy(true)
    setError('')
    try {
      const file = await makeFile(format, nodes, edges, partial)
      const a = document.createElement('a')
      a.href = URL.createObjectURL(file)
      a.download = 'Spectra-preview.' + format
      setTimeout(() => URL.revokeObjectURL(a.href), 30000)
      a.click()
    } catch {
      setError('Export failed. Try another format.')
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="sg-export">
      <span>Export shown graph</span>
      {['svg', 'png', 'mmd'].map((f) => (
        <button key={f} disabled={busy || !nodes.length} onClick={() => save(f)}>
          {f === 'mmd' ? 'Mermaid' : f.toUpperCase()}
        </button>
      ))}
      {error && <span role="alert">{error}</span>}
    </div>
  )
}
