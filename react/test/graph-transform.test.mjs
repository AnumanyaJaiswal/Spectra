import { test } from 'node:test'
import assert from 'node:assert/strict'
import { toFlowGraph } from '../src/features/graphs/utils/toFlowGraph.js'

const graph = {
  nodes: [
    { id: 'a', fileId: 'f', kind: 'FILE', qualifiedName: 'Backend/server.js' },
    { id: 'b', fileId: 'f', displayName: 'start', endLine: 12 },
  ],
  edges: [{ source: 'a', target: 'b', kind: 'CALLS', lines: [4], count: 1 }],
  omittedInFullView: { unresolved: 702 },
}
test('retains file callers, source lines and omitted counts', () => {
  const flow = toFlowGraph(graph)
  assert.equal(flow.nodes[0].data.label, 'Backend/server.js')
  assert.equal(flow.nodes[1].data.endLine, 12)
  assert.equal(flow.edges[0].id, 'a:CALLS:b')
  assert.deepEqual(flow.edges[0].data.lines, [4])
  assert.equal(flow.omittedInFullView.unresolved, 702)
  assert.equal(graph.edges[0].id, undefined)
})
test('rejects dangling edges', () => {
  assert.throws(() => toFlowGraph({ ...graph, nodes: [] }), /endpoint/)
})
test('keeps parallel kinds distinct', () => {
  const edge = graph.edges[0]
  const flow = toFlowGraph({ ...graph, edges: ['IMPORTS','EXPORTS'].map(kind => ({ ...edge, kind })) })
  assert.notEqual(flow.edges[0].id, flow.edges[1].id)
})
