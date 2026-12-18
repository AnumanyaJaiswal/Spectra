import { useEffect, useMemo, useState } from 'react'
import { ReactFlow, Background, Controls, MiniMap, Handle, Position, useNodesState, useReactFlow, ReactFlowProvider } from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import { layout } from './utils/layout'
import './canvas.css'

function SymbolCard({ data }) {
  return (
    <div className="sg-card" data-focus={data.focused} title={data.qualifiedName}>
      <Handle type="target" position={data.vertical ? Position.Top : Position.Left} />
      <div><span>{data.kind}</span> <small>↓ {data.incoming} · ↑ {data.outgoing}</small></div>
      <strong>{data.label}</strong>
      <Handle type="source" position={data.vertical ? Position.Bottom : Position.Right} />
    </div>
  )
}
const nodeTypes = { symbol: SymbolCard }

function Board({ model, onFocus, expanded }) {
  const [nodes, , onNodesChange] = useNodesState(model.nodes)
  const { fitView } = useReactFlow()
  useEffect(() => {
    const timer = setTimeout(() => fitView({ padding: 0.15, maxZoom: 1.1 }), 100)
    return () => clearTimeout(timer)
  }, [expanded, fitView])
  return (
    <ReactFlow nodes={nodes} edges={model.edges} onNodesChange={onNodesChange}
      nodeTypes={nodeTypes} nodesConnectable={false} deleteKeyCode={null}
      onNodeClick={(_, n) => onFocus(n.id)} fitView minZoom={0.02} maxZoom={2}
      fitViewOptions={{ padding: 0.15, maxZoom: 1.1 }}>
      <Background gap={20} color="#c6d1df" />
      <MiniMap pannable zoomable nodeColor="#6086ad" />
      <Controls showInteractive={false} />
    </ReactFlow>
  )
}

export default function GraphCanvas({ graph }) {
  const [focus, setFocus] = useState('')
  const [term, setTerm] = useState('')
  const [axis, setAxis] = useState('LR')
  const [expanded, setExpanded] = useState(false)
  const [reset, setReset] = useState(0)
  const current = graph.nodes.find(n => n.id === focus)
  const id = current?.id || ''
  const model = useMemo(() => layout(graph, id, axis), [graph, id, axis])
  const matches = term.trim() ? graph.nodes.filter(n =>
    n.qualifiedName.toLowerCase().includes(term.trim().toLowerCase())).slice(0, 10) : []
  useEffect(() => {
    if (!expanded) return
    const exit = e => { if (e.key === 'Escape') setExpanded(false) }
    window.addEventListener('keydown', exit)
    return () => window.removeEventListener('keydown', exit)
  }, [expanded])
  function select(value) { setFocus(value); setTerm('') }
  if (!graph.nodes.length) return <p role="status">No nodes in this view.</p>
  return (
    <div className={'sg-shell' + (expanded ? ' sg-expanded' : '')}>
      <div className="sg-bar">
        <div className="sg-search">
          <input aria-label="Find graph node" placeholder="Find a file or symbol…" value={term}
            onChange={e => setTerm(e.target.value)}
            onKeyDown={e => {
              if (e.key === 'Enter' && matches.length) select(matches[0].id)
              if (e.key === 'Escape') setTerm('')
            }} />
          {term.trim() && <div className="sg-results">
            {matches.length ? matches.map(n => <button key={n.id} onClick={() => select(n.id)}>{n.qualifiedName}</button>) : 'No matches'}
          </div>}
        </div>
        <button onClick={() => setAxis(axis === 'LR' ? 'TB' : 'LR')}>{axis === 'LR' ? 'Arrange vertically' : 'Arrange horizontally'}</button>
        <button onClick={() => { select(''); setReset(reset + 1) }}>Reset</button>
        <button onClick={() => setExpanded(!expanded)}>{expanded ? 'Exit fullscreen' : 'Fullscreen'}</button>
      </div>
      <div className="sg-info">
        <b>{model.nodes.length}/{graph.nodes.length} nodes · {model.edges.length}/{graph.edges.length} links</b>
        <span>{graph.cycleGroups.length} cycle groups · {graph.omittedInFullView?.unresolved ?? 0} unresolved</span>
      </div>
      <div className="sg-stage">
        <ReactFlowProvider key={JSON.stringify([id, axis, reset, graph.commitSha])}>
          <Board model={model} onFocus={select} expanded={expanded} />
        </ReactFlowProvider>
      </div>
      <div className="sg-info">
        {current ? <span>Direct links · <b>{current.qualifiedName}</b> · Line {current.startLine} · {current.incoming} in / {current.outgoing} out</span>
          : <span>Click a node for direct links. Drag to move it. Scroll to zoom.</span>}
        <span>Canvas limit: 100 nodes / 180 links. Search covers all nodes.</span>
      </div>
    </div>
  )
}
