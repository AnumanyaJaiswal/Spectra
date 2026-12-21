import { curve } from './geometry.js'

function clean(value) {
  return String(value ?? '')
    .replace(/[\p{Cc}\p{Cf}\p{Cs}]/gu, ' ')
    .slice(0, 240)
}
const xml = (value) =>
  clean(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
const safe = (value) =>
  clean(value)
    .replace(/[^\p{L}\p{N} ._/@:+-]/gu, ' ')
    .trim() || 'symbol'
const color = (value) => (/^#[\da-f]{6}$/i.test(value) ? value : '#64748b')

// React Flow graph ko Mermaid flowchart text mein convert karta hai.
export function mermaid(nodes, edges, partial = false) {
  const ids = new Map(nodes.map((n, i) => [n.id, 'n' + i]))
  const lines = [
    'flowchart ' + (nodes[0]?.data.vertical ? 'TB' : 'LR'),
    '  %% Spectra visible preview' + (partial ? ' (partial analysis)' : ''),
  ]
  for (const n of nodes) lines.push('  ' + ids.get(n.id) + '["' + safe(n.data.label) + '"]')
  for (const e of edges)
    lines.push(
      '  ' +
        ids.get(e.source) +
        ' -->|' +
        safe(e.data.kind) +
        ' x' +
        (Number(e.data.count) || 1) +
        '| ' +
        ids.get(e.target),
    )
  return lines.join('\n') + '\n'
}

export function svg(nodes, edges, partial = false) {
  if (!nodes.length) throw Error('Empty preview')
  const positions = new Map(nodes.map((n) => [n.id, n.position]))
  const xs = nodes.map((n) => n.position.x),
    ys = nodes.map((n) => n.position.y)
  const left = Math.min(...xs) - 120,
    top = Math.min(...ys) - 210
  const width = Math.ceil(Math.max(...xs) - left + 460),
    height = Math.ceil(Math.max(...ys) - top + 250)
  if (!Number.isFinite(width + height)) throw Error('Invalid layout')
  const parts = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="${left} ${top} ${width} ${height}" font-family="sans-serif">`,
    `<rect x="${left}" y="${top}" width="${width}" height="${height}" fill="#f6f9fd"/>`,
    `<text x="${left + 28}" y="${top + 35}" fill="#183b60">Spectra · ${nodes.length} nodes · ${edges.length} links${partial ? ' · Partial analysis' : ''}</text>`,
    '<defs><marker id="tip" markerWidth="8" markerHeight="8" refX="8" refY="4" orient="auto"><path d="M0 0L8 4L0 8Z" fill="#475569"/></marker></defs>',
  ]
  for (const e of edges) {
    const s = positions.get(e.source),
      t = positions.get(e.target),
      v = e.data.vertical
    const [path, x, y] = curve(
      s.x + (v ? 111 : 222),
      s.y + (v ? 74 : 37),
      t.x + (v ? 111 : 0),
      t.y + (v ? 0 : 37),
      e.data,
      e.source === e.target,
    )
    parts.push(
      `<path d="${path}" fill="none" stroke="${color(e.style?.stroke)}" stroke-width="2" marker-end="url(#tip)"><title>${xml(e.data.kind)}</title></path>`,
    )
    if (e.label)
      parts.push(`<text x="${x}" y="${y}" fill="#193354" font-size="12">${xml(e.label)}</text>`)
  }
  for (const {
    position: { x, y },
    data: d,
  } of nodes) {
    const label = clean(d.label)
    parts.push(
      `<g transform="translate(${x} ${y})"><title>${xml(label)}</title><rect width="222" height="74" rx="11" fill="${d.cyclic ? '#fff1f2' : 'white'}" stroke="${d.focused ? '#2563eb' : d.cyclic ? '#be123c' : '#adc2da'}" stroke-width="2"/><text x="12" y="24" font-size="11" fill="#176555">${xml(d.kind)}</text><text x="12" y="51" font-size="14" fill="#132a45">${xml(label.length > 23 ? label.slice(0, 22) + '…' : label)}</text></g>`,
    )
  }
  return { text: parts.join('') + '</svg>', width, height }
}

// PNG export ke liye image ka safe size aur scale calculate karta hai.
export function rasterSize(width, height) {
  const scale = Math.min(2, 4096 / Math.max(width, height), Math.sqrt(12000000 / (width * height)))
  return [width, height].map((n) => Math.max(1, Math.floor(n * scale)))
}
