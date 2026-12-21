// React Flow and SVG exports use the same control points.
export function lanes(edges, vertical) {
  const pairs = new Map()
  for (const e of edges) {
    const key = JSON.stringify([e.source, e.target].sort())
    if (!pairs.has(key)) pairs.set(key, [])
    pairs.get(key).push(e)
  }
  for (const list of pairs.values())
    list.forEach((e, i) => {
      e.data.lane = i - (list.length - 1) / 2
      e.data.vertical = vertical
      e.type = 'routed'
    })
}

export function curve(x, y, a, b, data, loop) {
  const { vertical, lane = 0, bus } = data
  const off = lane * 44
  if (loop) {
    const d = vertical ? 204 + off : 105 + off
    return vertical
      ? [
          'M' +
            x +
            ' ' +
            y +
            ' c' +
            d +
            ' 66 ' +
            (a - x + d) +
            ' ' +
            (b - y - 66) +
            ' ' +
            (a - x) +
            ' ' +
            (b - y),
          x + 0.75 * d,
          (y + b) / 2,
        ]
      : [`M${x} ${y} C${x + 60} ${y - d} ${a - 60} ${b - d} ${a} ${b}`, (x + a) / 2, y - 0.75 * d]
  }
  const p = vertical ? y : x,
    q = vertical ? x : y
  const u = vertical ? b : a,
    v = vertical ? a : b
  const pt = (s, t) => (vertical ? t + ' ' + s : s + ' ' + t)
  if (bus && u - p > (vertical ? 160 : 320)) {
    const rail = q + (v >= q ? 1 : -1) * (vertical ? 140 : 67) + lane * 8
    const path = [
      [p, q],
      [p + 28, q],
      [p + 28, rail],
      [u - 28, rail],
      [u - 28, v],
      [u, v],
    ]
    return [
      'M' + path.map((pair) => pt(...pair)).join(' L'),
      vertical ? rail : (p + u) / 2,
      vertical ? (p + u) / 2 : rail,
    ]
  }
  const reach = Math.max(48, (u - p) / 2)
  const bend = off + (u <= p && Math.abs(q - v) < 60 ? (vertical ? 184 : 90) : 0)
  return [
    `M${x} ${y} C${pt(p + reach, q + bend)} ${pt(u - reach, v + bend)} ${a} ${b}`,
    (x + a) / 2 + (vertical ? bend * 0.75 : 0),
    (y + b) / 2 + (vertical ? 0 : bend * 0.75),
  ]
}
