const pattern = /<anonymous(?:@(\d+):(\d+))?>$/i
export function anonymous(n) {
  return pattern.test(n.name || n.displayName || n.qualifiedName)
}

// The parser stores 1-based start positions. Read only the expression immediately before it.
export function callbackName(n, lines) {
  const token = pattern.exec(n.name || n.displayName || n.qualifiedName)
  if (!token) return null
  const line = Number(token[1]) || n.startLine
  const col = Number(token[2])
  const file = n.filePath?.split('/').pop() || 'source'
  const location = file + ':' + line + (col ? ':' + col : '')
  const owner = n.qualifiedName?.replace(pattern, '').replace(/\.$/,'').split('.').at(-1)
  const fallback = (owner && !owner.includes('<') && !n.filePath?.endsWith('.' + owner)
    ? owner + ' callback' : 'Callback') + ' · ' + location
  if (!lines?.[line-1] || !col || n.startLine !== line || col > lines[line-1].length) return fallback
  const prefix = (lines.slice(Math.max(0,line-4),line-1).join('\n') + '\n' +
    lines[line-1].slice(0,col-1)).slice(-300)
  const call = prefix.match(/([\w$]+(?:\.[\w$]+)*)\s*\(\s*(?:['"][^'"\n]*['"]\s*,\s*)?$/)
  const binding = prefix.match(/([\w$]+)\s*[:=]\s*$/)
  if (call) return call[1] + ' callback · ' + location
  if (binding) return binding[1] + ' · ' + location
  return fallback
}
