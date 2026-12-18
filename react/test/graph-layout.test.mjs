import { test } from 'node:test'
import assert from 'node:assert/strict'
import { layout } from '../src/features/graphs/utils/layout.js'

const nodes = Array.from({ length: 210 }, (_, i) => ({ id: String(i), qualifiedName: 'file' + i }))
const edges = nodes.slice(1).map(n => ({ source: '0', target: n.id, kind: 'IMPORTS' }))
test('caps the preview without dangling edges', () => {
  const g = layout({ nodes, edges })
  const ids = new Set(g.nodes.map(n => n.id))
  assert.equal(ids.size, 100)
  assert.ok(g.edges.every(e => ids.has(e.source) && ids.has(e.target)))
})
test('finds off-screen nodes and preserves arrow direction', () => {
  const g = layout({ nodes, edges }, '209', 'TB')
  assert.equal(g.nodes.length, 2)
  assert.ok(g.nodes[0].position.y < g.nodes[1].position.y)
  assert.equal(g.edges[0].source, '0')
})
test('supports empty and recursive graphs', () => {
  assert.equal(layout({ nodes: [], edges: [] }).nodes.length, 0)
  const g = layout({ nodes: nodes.slice(0,1), edges: [{ source: '0', target: '0', kind: 'CALLS' }] })
  assert.ok(Number.isFinite(g.nodes[0].position.x))
})
