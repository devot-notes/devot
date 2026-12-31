// Mirrors the *necessary* first characters of HEADING and FENCE in
// palette/outlineEntries.ts. Keep whole candidate lines, including all
// opening and closing fences. Only the shipping parser interprets them.
// Anything that might require Setext context goes to that parser intact.
export function headingInput(text) {
  if (text.length < 65536 || text.includes('\r')) return { text }
  const lines = []
  const kept = []
  let start = 0
  let line = 1
  while (start < text.length) {
    const lf = text.indexOf('\n', start)
    const end = lf < 0 ? text.length : lf
    if (start === 0 && text.slice(0, end).trim() === '---') return { text }
    let tail = end
    while (tail > start && (text.charCodeAt(tail - 1) === 32 || text.charCodeAt(tail - 1) === 9))
      tail--
    if (tail > start && (text.charCodeAt(tail - 1) === 45 || text.charCodeAt(tail - 1) === 61))
      return { text }
    let at = start
    while (at < start + 3 && text.charCodeAt(at) === 32) at++
    const ch = text.charCodeAt(at)
    if (ch === 35 || ch === 96 || ch === 126) {
      kept.push(text.slice(start, end))
      lines.push(line)
    }
    start = end + 1
    line++
  }
  return { text: kept.join('\n'), lines }
}
