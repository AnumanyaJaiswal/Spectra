import { BaseEdge } from '@xyflow/react'

export function RecursiveEdge({ id, sourceX: x, sourceY: y, targetX: a, targetY: b, style, markerEnd, label }) {
  const path = Math.abs(x - a) > Math.abs(y - b)
    ? `M ${x} ${y} C ${x+60} ${y-100} ${a-60} ${b-100} ${a} ${b}`
    : `M ${x} ${y} C ${x+200} ${y+60} ${a+200} ${b-60} ${a} ${b}`
  return <BaseEdge {...{ id, path, style, markerEnd }} label={label}
    labelX={Math.abs(x-a) > Math.abs(y-b) ? (x+a)/2 : x+150}
    labelY={Math.abs(x-a) > Math.abs(y-b) ? y-75 : (y+b)/2} />
}

export default function CallTools({ names, current, model, index, direction, setDirection, depth, setDepth, select }) {
  if (!current) return <div className="sg-info">Select a function to explore possible calls. Arrows show caller → callee, not execution order.</div>
  const { id } = current
  const callers = model.edges.filter(e => e.target === id)
  const callees = model.edges.filter(e => e.source === id)
  const truncated = model.nodes.length < model.availableNodes || model.edges.length < model.availableEdges
  return <section className="sg-files sg-calls" aria-label="Function calls">
    <strong>{names.get(id) || current.qualifiedName}</strong> · {current.kind} · {current.filePath || 'Unknown file'} · Line {current.startLine ?? '—'}
    {index.groups.has(id) && <b> · Recursive cycle</b>}
    <div className="sg-options">
      {Object.entries({ in: 'Callers', out: 'Callees', both: 'Both' }).map(([key, name]) =>
        <button key={key} aria-pressed={direction === key} onClick={() => setDirection(key)}>{name}</button>)}
      <label>Depth <select value={depth} onChange={e => setDepth(Number(e.target.value))}>
        {Array.from({ length: 11 }, (_, i) => <option key={i}>{i}</option>)}
      </select></label>
    </div>
    <div className="sg-key"><b>Blue · callers</b><b>Green · callees</b><b>Red · recursion</b>Gray · other links</div>
    <div role="status">Direct links shown / total · {callers.length}/{current.incoming} incoming · {callees.length}/{current.outgoing} outgoing
      {truncated && <strong> · Preview limited from {model.availableNodes} nodes and {model.availableEdges} links in reach</strong>}
    </div>
    <details>
      <summary>Visible call sites ({model.edges.length})</summary>
      <p>×N counts occurrences. Up to 10 distinct source lines per link. Static calls may not run.</p>
      {model.edges.map(({ id: key, source, target, data }) => <div key={key}>
        {[source, target].map((k, i) => {
          const n = index.nodes.get(k)
          return <span key={i}>{i ? ' → ' : ''}<button onClick={() => select(k)}>{names.get(k) || n.qualifiedName} ({n.filePath}:{n.startLine})</button></span>
        })}
        {' ×'}{data.count ?? 1} · Lines {data.lines?.join(', ') || 'unknown'} {source === target ? '· Self-call' : data.cyclic ? '· Cycle' : ''}
      </div>)}
    </details>
  </section>
}
