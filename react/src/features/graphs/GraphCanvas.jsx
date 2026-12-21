import SourceLinks from './SourceLinks'
import { useTrail } from './useTrail'
import { useFocusedNames } from './useFocusedNames'
import { Unresolved } from './Unresolved'
import { useEffect, useMemo, useState } from 'react'
import { BaseEdge, ReactFlow, Background, Controls, MiniMap, Handle, Position, useNodesState, useReactFlow, ReactFlowProvider } from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import { layout } from './utils/layout'
import FileTools from './FileTools'
import { fileIndex, fileView, fileLayout } from './utils/fileView'
import CallTools from './CallTools'
import { callIndex, callLayout } from './utils/callView'
import './canvas.css'

import GraphExport from './GraphExport'
import { curve } from './utils/geometry'

function RoutedEdge({ id, source, target, sourceX, sourceY, targetX, targetY, data, label, style, markerEnd }) {
  const [path,labelX,labelY] = curve(sourceX,sourceY,targetX,targetY,data,source===target)
  return <BaseEdge {...{ id, path, labelX, labelY, style, markerEnd, label }} />
}
const edgeTypes = { recursive: RoutedEdge, routed: RoutedEdge }

function SymbolCard({ data }) {
  return (
    <div className="sg-card" data-focus={data.focused} data-cycle={data.cyclic} title={data.context || data.qualifiedName}>
      <Handle type="target" position={data.vertical ? Position.Top : Position.Left} />
      <div><span>{data.kind}</span> <small>↓ {data.incoming} · ↑ {data.outgoing}</small></div>
      <strong>{data.label}</strong>
      <Handle type="source" position={data.vertical ? Position.Bottom : Position.Right} />
    </div>
  )
}
const nodeTypes = { symbol: SymbolCard }

function Board({ model, onFocus, expanded, onEdge, partial }) {
  const [positions, , onNodesChange] = useNodesState(model.nodes)
  const nodes = useMemo(() => positions.map((n,i) => ({ ...n, data: model.nodes[i].data })), [positions, model])
  const { fitView } = useReactFlow()
  useEffect(() => {
    const timer = setTimeout(() => fitView({ padding: 0.15, maxZoom: 1.1 }), 100)
    return () => clearTimeout(timer)
  }, [expanded, fitView])
  return (
    <>
    <GraphExport nodes={nodes} edges={model.edges} partial={partial} />
    <ReactFlow nodes={nodes} edges={model.edges} onNodesChange={onNodesChange}
      edgeTypes={edgeTypes} nodeTypes={nodeTypes} nodesConnectable={false} deleteKeyCode={null}
      onEdgeClick={onEdge ? (_, edge) => onEdge(edge.id) : undefined}
      onNodeClick={(_, n) => onFocus(n.id)} fitView minZoom={0.02} maxZoom={2}
      fitViewOptions={{ padding: 0.15, maxZoom: 1.1 }}>
      <Background gap={20} color="#c6d1df" />
      <MiniMap pannable zoomable nodeColor="#6086ad" />
      <Controls showInteractive={false} />
    </ReactFlow>
    </>
  )
}

export default function GraphCanvas({ graph: raw, trail, scan, revision, incomplete = false, entryId = '', EvidencePanel, evidenceProps }) {
  const local = useTrail({})
  const nav = trail || local
  const initial = { mode: 'files', path: '', cycle: '', focus: entryId, axis: 'LR',
    direction: entryId ? 'out' : 'both', depth: entryId ? 2 : 1 }
  const panel = nav.state.panel || initial
  const { mode, path, cycle, focus, axis, direction, depth } = panel
  function move(patch) {
    choose('')
    const next = { ...panel, ...patch }
    if (Object.keys(next).some(k => next[k] !== panel[k])) nav.push({ ...nav.state, panel: next })
  }
  const setDirection = direction => move({ direction })
  const setDepth = depth => move({ depth })
  const source = useMemo(() => !scan || scan.analysisId !== raw.analysisId ? raw :
    { ...raw, entries: new Set(scan.report.packages.flatMap(p => p.entryPoints?.map(e => e.path) || [])) },
    [raw, scan])
  const calls = useMemo(() => source.view === 'calls' ? callIndex(source) : null, [source])
  const index = useMemo(() => source.view === 'files' ? fileIndex(source) : null, [source])
  const graph = useMemo(() => index ? fileView(source, index, mode, path, cycle) : source,
    [source, index, mode, path, cycle])
  const [edgeId, choose] = useState('')
  const [term, setTerm] = useState('')
  const [expanded, setExpanded] = useState(false)
  const [reset, setReset] = useState(0)
  const current = graph.nodes.find(n => n.id === focus)
  const id = current?.id || ''
  const base = useMemo(() => index ? fileLayout(graph, index, id, axis, direction)
    : calls ? callLayout(graph, calls, id, axis, direction, depth)
    : layout(graph, id, axis), [graph, index, id, axis, direction, calls, depth])
  const { model, names } = useFocusedNames(base, calls && id, graph)
  const matches = useMemo(() => {
    const query = term.trim().toLowerCase()
    const result = []
    if (query) for (const n of graph.nodes) {
      const text = calls ? [n.qualifiedName, n.filePath, n.id].join(' ') : n.qualifiedName
      if (text.toLowerCase().includes(query)) result.push(n)
      if (result.length === 10) break
    }
    return result
  }, [term, graph, calls])
  useEffect(() => {
    if (!expanded) return
    const exit = e => { if (e.key === 'Escape') setExpanded(false) }
    window.addEventListener('keydown', exit)
    return () => window.removeEventListener('keydown', exit)
  }, [expanded])
  function change(next, folder = '', group = '') {
    move({ mode: next, path: folder, cycle: group, focus: entryId, direction: initial.direction })
    setTerm('')
  }
  function select(value) {
    if (index && value && mode === 'folders') {
      change('files', graph.nodes.find(n => n.id === value).qualifiedName)
      return
    }
    move({ focus: value, path: index ? '' : path, direction: calls ? direction : 'both' })
    setTerm('')
  }
  if (!source.nodes.length) return <div className="sg-bar">
    <button disabled={!nav.canBack} onClick={nav.back}>← Back</button>
    <p role="status">No nodes in this view.</p>
  </div>
  return (
    <div className={'sg-shell' + (expanded ? ' sg-expanded' : '')}>
      {index && <FileTools {...{ index, source, mode, change, path, cycle, current, direction, setDirection }} />}
      {entryId && current?.id !== entryId && <div className="sg-info">Exploring another symbol. Reset to handler to return to the route.</div>}
      {calls && <CallTools names={names} index={calls} {...{ current, model, direction, setDirection, depth, setDepth, select }} />}
      {calls && id && graph.omittedInFullView?.unresolved > 0 && <Unresolved graph={graph} revision={revision} id={id} />}
      <div className="sg-bar">
        <button disabled={!nav.canBack} onClick={() => { choose(''); nav.back(); setTerm('') }}>← Back</button>
        <div className="sg-search">
          <input aria-label="Find graph node" placeholder={EvidencePanel ? "Find a package or folder…" : "Find a file or symbol…"} value={term}
            onChange={e => setTerm(e.target.value)}
            onKeyDown={e => {
              if (e.key === 'Enter' && matches.length) select(matches[0].id)
              if (e.key === 'Escape') setTerm('')
            }} />
          {term.trim() && <div className="sg-results">
            {matches.length ? matches.map(n => <button key={n.id} onClick={() => select(n.id)}>{n.qualifiedName}{calls && <small>{n.filePath} · Line {n.startLine} · {n.id}</small>}</button>) : 'No matches'}
          </div>}
        </div>
        <button onClick={() => move({ axis: axis === 'LR' ? 'TB' : 'LR' })}>{axis === 'LR' ? 'Arrange vertically' : 'Arrange horizontally'}</button>
        <button onClick={() => { choose(''); nav.clear({ ...nav.state, panel: initial }); setTerm(''); setReset(reset + 1) }}>{entryId ? 'Reset to handler' : 'Reset'}</button>
        <button onClick={() => setExpanded(!expanded)}>{expanded ? 'Exit fullscreen' : 'Fullscreen'}</button>
      </div>
      <div className="sg-info">
        <b>{model.nodes.length}/{graph.nodes.length} nodes · {model.edges.length}/{graph.edges.length} links</b>
        {EvidencePanel ? <span>Arrows follow recorded file relationships</span> : <span>{graph.cycleGroups.length} cycle groups · {graph.omittedInFullView?.unresolved ?? 0} unresolved</span>}
      </div>
      {EvidencePanel && <EvidencePanel {...evidenceProps} node={current} select={select} close={() => setExpanded(false)} />}
      {!EvidencePanel && mode !== 'folders' && <SourceLinks {...{ graph, model, current, edgeId, choose }}
        close={() => setExpanded(false)} />}
      <div className="sg-stage">
        {!graph.nodes.length ? <p role="status" className="sg-empty">No circular dependencies detected in this file graph.</p> :
        <ReactFlowProvider key={JSON.stringify([id, axis, reset, graph.commitSha, graph.analysisId, revision, model.nodes.map(n => n.id), mode, path, cycle, direction, depth])}>
          <Board partial={incomplete || graph.staticAnalysisStatus === 'PARTIAL'} onEdge={!EvidencePanel && mode !== 'folders' ? choose : undefined} model={model} onFocus={select} expanded={expanded} />
        </ReactFlowProvider>}
      </div>
      <div className="sg-info">
        {EvidencePanel ? <span>Select a node for supporting files and links.</span> : calls ? <span>Possible calls · Card counts and graph totals cover the full snapshot.</span> : current ? <span>Direct links · <b>{current.qualifiedName}</b> · Line {current.startLine} · {index && 'Full graph: '}{current.incoming} in / {current.outgoing} out</span>
          : <span>Click a node for direct links. Drag to move it. Scroll to zoom.</span>}
        <span>Canvas limit: 100 nodes / 180 links. {index ? 'Search covers this view.' : 'Search covers all nodes.'}</span>
      </div>
    </div>
  )
}
