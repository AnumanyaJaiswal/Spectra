import { layout } from '../src/features/graphs/utils/layout.js'
for (const [kind, count] of [
  ['isolated', 100],
  ['pairs', 100],
  ['hub', 100],
  ['large', 10000],
]) {
  const nodes = Array.from({ length: count }, (_, i) => ({
    id: String(i),
    qualifiedName: 'src/module' + i + '.ts',
    kind: 'FILE',
  }))
  const edges = []
  for (let i = 1; i < count; i++) {
    if (kind === 'isolated' || (kind === 'pairs' && !(i % 2))) continue
    edges.push({ source: kind === 'pairs' ? String(i - 1) : '0', target: String(i), kind: 'IMPORTS' })
  }
  const json = JSON.stringify({ view: 'files', nodes, edges })
  const times = []
  let model
  for (let i = 0; i < 6; i++) {
    const graph = JSON.parse(json)
    const start = performance.now()
    model = layout(graph)
    if (i) times.push(performance.now() - start)
  }
  const span = (k) =>
    Math.max(...model.nodes.map((n) => n.position[k])) -
    Math.min(...model.nodes.map((n) => n.position[k]))
  console.log(
    kind,
    json.length,
    'bytes',
    times.sort((a, b) => a - b)[2].toFixed(1),
    'ms',
    span('x') + 222,
    span('y') + 74,
  )
}
