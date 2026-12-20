import test from 'node:test'
import assert from 'node:assert/strict'
import { callIndex, callLayout } from '../src/features/graphs/utils/callView.js'

function graph(ids, pairs, cycleGroups = []) {
  return { view: 'calls', cycleGroups,
    nodes: [...ids].map(id => ({ id, qualifiedName: 'login', filePath: id + '.js',
      kind: id === 'A' ? 'FILE' : 'FUNCTION', displayName: id.startsWith('_') ? '<anonymous@1>' : 'login' })),
    edges: pairs.map(([source, target]) => ({ source, target, kind: 'CALLS', count: 2, lines: [3, 9] })) }
}
const show = (g, id, dir, depth) => callLayout(g, callIndex(g), id, 'LR', dir, depth)
const ids = m => m.nodes.map(n => n.id).sort().join('')
test('both uses separate walks, retains original arrows, file nodes and duplicate names', () => {
  const g = graph('ABCDX', ['AB', 'BC', 'CD', 'XB'])
  assert.equal(ids(show(g, 'B')), 'ABCX')
  assert.equal(ids(show(g, 'B', 'both', 2)), 'ABCDX')
  for (const dir of ['out', 'both']) assert.equal(ids(show(g, 'A', dir, 3)), 'ABCD')
  const m = show(g, 'C', 'in', 2)
  assert.equal(ids(m), 'ABCX')
  assert.ok(m.edges.some(e => e.source === 'A' && e.target === 'B'))
  assert.equal(m.nodes.find(n => n.data.focused).data.filePath, 'C.js')
})
test('self recursion, mutual cycles, grouped sites and bridges', () => {
  const g = graph('ABCD', ['AA','AB','BA','BC','CD','DC'], [['A','B'],['C','D']])
  const m = show(g, 'A', 'both', 0)
  assert.equal(ids(m), 'A')
  assert.equal(m.edges[0].type, 'recursive')
  assert.equal(m.edges[0].label, '×2')
  assert.deepEqual(m.edges[0].data.lines, [3,9])
  for (const e of show(g,'A','out',10).edges) assert.equal(e.data.cyclic, e.source+e.target !== 'BC')
})
test('empty, stale, isolated and anonymous bridge', () => {
  assert.equal(ids(show(graph('',[]),'gone')), '')
  const g = graph('A_BZ', ['A_','_B'])
  assert.equal(ids(show(g,'gone')), 'ABZ_')
  assert.equal(ids(show(g,'Z')), 'Z')
  assert.equal(ids(show(g,'A','out',2)), 'AB_')
  assert.equal(ids(show(g,'_')), 'AB_')
})
for (const n of [0,85,99,100,130]) test('overview priority with '+n+' named symbols', () => {
  const names = Array.from({length:n}, (_,i) => String(i))
  const callbacks = Array.from({length:110}, (_,i) => '_'+i)
  const g = graph([...callbacks,...names], callbacks.slice(1).map(k => [callbacks[0],k]))
  const m = show(g,'')
  assert.equal(m.nodes.filter(x => !x.id.startsWith('_')).length, Math.min(100,n))
  assert.ok(show(g,'_109').nodes.some(x => x.id === '_109' && x.data.focused))
})
test('dense hub reserves real paths, limits links and keeps named peers', () => {
  const peers = Array.from({length:120}, (_,i) => String(i))
  const g = graph(['A','_',...peers], ['A_', ...peers.map(k => ['A',k]),
    ...peers.slice(0,4).flatMap(k => peers.map(t => [k,t]))])
  const m = show(g,'A','out',2)
  assert.equal(m.availableNodes,122)
  assert.equal(m.nodes.length,100)
  assert.equal(m.edges.length,180)
  const keys = new Set(m.nodes.map(n => n.id))
  assert.ok(!keys.has('_'))
  assert.ok(m.edges.every(e => keys.has(e.source) && keys.has(e.target)))
  assert.equal(m.edges.filter(e => e.source === 'A').length,99)
})
