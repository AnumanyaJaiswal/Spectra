export default function FileTools({ index, source, mode, change, path, cycle, current, direction, setDirection }) {
  const omitted = source.omittedInFullView || {}
  return (
    <div className="sg-files">
      <div className="sg-options">
        {['files', 'folders', 'cycles'].map(m =>
          <button key={m} aria-pressed={mode === m} onClick={() => change(m)}>{m === 'cycles' ? 'Cycles (' + source.cycleGroups.length + ')' : m}</button>)}
        {mode === 'files' && <select aria-label="Folder filter" value={path} onChange={e => change('files', e.target.value)}>
          <option value="">All folders</option>
          {[...index.groups.keys()].sort().map(p => <option key={p} value={p}>{p} ({index.groups.get(p).files.length})</option>)}
        </select>}
        {mode === 'cycles' && source.cycleGroups.length > 0 && <select aria-label="Cycle group" value={cycle} onChange={e => change('cycles', '', e.target.value)}>
          <option value="">All cycle groups</option>
          {source.cycleGroups.map((group, i) => <option key={i} value={i}>Group {i+1} · {group.length} files</option>)}
        </select>}
        {current && <select aria-label="Link direction" value={direction} onChange={e => setDirection(e.target.value)}>
          <option value="both">Both directions</option>
          <option value="out">Depends on</option>
          <option value="in">Used by</option>
        </select>}
      </div>
      <div className="sg-key">
        {current ? <><b>Blue · Depends on</b><b>Green · Used by</b></> :
          <span>{mode === 'folders' ? 'Click a folder to see its files. Only cross-folder links are shown.' :
            path ? 'Only internal links are shown. Select a file to see all its direct links.' :
            mode === 'cycles' ? 'Only links within each cycle group are shown.' : 'Select a file to explore its direct links.'}</span>}
        <b>Red · Circular dependency</b>
        <span>Full graph · {omitted.external ?? 0} external references · {omitted.assets ?? 0} assets omitted</span>
      </div>
    </div>
  )
}
