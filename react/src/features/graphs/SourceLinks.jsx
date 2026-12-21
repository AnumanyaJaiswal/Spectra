import { useContext } from 'react'
import { SourceContext } from './sourceContext'
import { definition, site, validRange } from './utils/sourceJump'

export default function SourceLinks({ graph, model, current, edgeId, choose, close }) {
  const open = useContext(SourceContext)
  if (!open || graph.view === 'architecture' || current?.kind === 'FOLDER') return null
  const nodes = new Map(model.nodes.map(n => [n.id, n.data]))
  const links = model.edges.filter(e => nodes.get(e.source)?.fileId)
  const edge = links.find(e => e.id === edgeId)
  const caller = edge && nodes.get(edge.source)
  const label = id => nodes.get(id)?.label || id
  const target = current && definition(graph, current)
  function jump(location, event) {
    close()
    open(location, event.currentTarget)
  }
  if (!target && !links.length) return null
  return <div className="sg-source">
    {target && (validRange(target.start, target.end)
      ? <button type="button" onClick={e => jump(target, e)}>
        {target.kind === 'File' ? 'Open file' : 'Open definition · L' + target.start}
      </button> : <span>Definition range unavailable</span>)}
    {links.length > 0 && <select aria-label="Source relationship" value={edge?.id || ''}
      onChange={e => choose(e.target.value)}>
      <option value="">Select an arrow to inspect its source</option>
      {links.map(e => <option key={e.id} value={e.id}>
        {label(e.source)} → {label(e.target)} · {e.data.kind} · {nodes.get(e.source).filePath}
      </option>)}
    </select>}
    {edge && <div role="group" aria-label="Recorded source lines">
      <span>{caller.filePath} · {edge.data.kind === 'CALLS' ? 'Call sites' : 'References'}</span>
      {edge.data.lines?.length ? edge.data.lines.map(line =>
        <button type="button" key={line} onClick={e => jump(site(graph, caller, edge.data, line), e)}>L{line}</button>
      ) : <span>No line recorded</span>}
      {edge.data.count > edge.data.lines?.length && <small>Showing recorded distinct lines only</small>}
    </div>}
  </div>
}
