import { test } from 'node:test'
import assert from 'node:assert/strict'
import { layout } from '../src/features/graphs/utils/layout.js'
import { curve } from '../src/features/graphs/utils/geometry.js'
import { mermaid, svg, rasterSize } from '../src/features/graphs/utils/exportGraph.js'

const nodes = Array.from({ length: 100 }, (_, i) => ({
  id: String(i),
  qualifiedName: 'file' + i,
  kind: 'FILE',
}))
const link = (a, b, kind = 'IMPORTS') => ({ source: String(a), target: String(b), kind })
const hub = nodes.slice(1).map((n) => link(0, n.id))
for (const [name, edges] of [
  ['isolated', []],
  ['pairs', nodes.slice(0, 50).map((_, i) => link(2 * i, 2 * i + 1))],
  ['hub', hub],
  ['incoming', hub.map((e) => link(e.target, 0))],
]) {
  test(name + ' packs in both orientations without card collisions', () => {
    for (const axis of ['LR', 'TB']) {
      const out = layout({ nodes, edges }, '', axis)
      assert.equal(out.nodes.length, 100)
      assert.equal(out.edges.length, edges.length)
      const points = out.nodes.map((n) => n.position)
      for (const [i, p] of points.entries()) {
        assert.ok(p.x >= 0 && p.y >= 0 && p.x < 4000 && p.y < 4000)
        for (const q of points.slice(0, i))
          assert.ok(Math.abs(p.x - q.x) >= 222 || Math.abs(p.y - q.y) >= 74)
      }
    }
  })
}
test('parallel links preserve identity and distinct routes', () => {
  const links = [link(0, 1), link(0, 1, 'EXPORTS'), link(1, 0)]
  const g = layout({ nodes: nodes.slice(0, 2), edges: links })
  assert.equal(new Set(g.edges.map((e) => curve(0, 0, 200, 10, e.data, false)[0])).size, 3)
  assert.ok(g.edges.every((e) => !('lane' in links[0]) && e.data.kind))
})
test('export contains only selected nodes and sanitized labels', () => {
  const g = layout(
    {
      nodes: [{ ...nodes[0], qualifiedName: '"><script>bad</script>\n%%{init}%%' }, ...nodes.slice(1)],
      edges: [link(0, 1)],
    },
    '0',
  )
  const xml = svg(g.nodes, g.edges, true).text
  assert.ok(
    xml.includes('&lt;script&gt;') && !xml.includes('<script>') && xml.includes('Partial analysis'),
  )
  assert.ok(!xml.includes('file99'))
  const m = mermaid(g.nodes, g.edges, true)
  assert.ok(!m.includes('%%{') && !m.includes('<script>') && m.includes('n0 -->|IMPORTS x1| n1'))
})
test('large payload caps and PNG canvas bounds', () => {
  const many = Array.from({ length: 10000 }, (_, i) => ({ ...nodes[0], id: String(i) }))
  const g = layout({ nodes: many, edges: many.slice(1).map((n) => link('0', n.id)) })
  assert.equal(g.nodes.length, 100)
  assert.equal(g.edges.length, 99)
  for (const size of [
    [50000, 50000],
    [1000, 30000],
    [30000, 1],
  ]) {
    const [w, h] = rasterSize(...size)
    assert.ok(w * h <= 12000000 && w <= 4096 && h <= 4096 && w * h > 0)
  }
})
test('loops and dragged coordinates survive export', () => {
  const g = layout({ nodes: nodes.slice(0, 1), edges: [link(0, 0)] })
  g.nodes[0].position = { x: -345, y: 129 }
  const output = svg(g.nodes, g.edges)
  assert.match(output.text, /translate\(-345 129\)/)
  assert.ok(!output.text.includes('NaN'))
  assert.throws(() => svg([], []))
})
