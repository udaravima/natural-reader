// Only plain, bounded text and integer positions are accepted from the worker.
export function readTrace(raw, code) {
  if (typeof raw !== 'string' || raw.length > 131072) return null
  try {
    const {steps, truncated} = JSON.parse(raw)
    if (!Array.isArray(steps) || steps.length > 200 || typeof truncated !== 'boolean') return null
    const lines = code.split(/\r\n?|\n/)
    const visits = new Map()
    const events = steps.map(([line, event, scope, variables]) => {
      if (!Number.isInteger(line) || line < 1 || line > lines.length ||
          !['line', 'return', 'exception'].includes(event) ||
          typeof scope !== 'string' || scope.length > 64 ||
          !Array.isArray(variables) || variables.length > 12 ||
          !variables.every(pair => Array.isArray(pair) && pair.length === 2 &&
            pair.every(text => typeof text === 'string' && text.length <= 128))) throw new Error()
      const visit = (visits.get(line) || 0) + (event === 'line' ? 1 : 0)
      visits.set(line, visit)
      return {line, event, scope, variables, visit, source: lines[line - 1].slice(0, 300)}
    })
    return {events, truncated}
  } catch {
    return null
  }
}

export function hex(n, width = 2) {
  return n.toString(16).padStart(width, '0').toUpperCase()
}
