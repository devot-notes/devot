// A sufficient boundary for Devot's current Markdown grammar, not a
// general-purpose splitter. Keep one entire top-level paragraph BEFORE
// the selection and the complete tail (including list siblings, Setext
// underlines and fence ends). Never guess at an ambiguous prefix.
export function commandStart(source, from) {
  if (from < 65536 || source.startsWith('---') || source.includes('\r')) return 0
  // At column zero after a truly empty line a letter starts fresh prose,
  // outside an indented code block, lazy continuation, list or quote.
  // A single line followed by another blank cannot be a table or Setext.
  const floor = Math.max(0, from - 16384)
  let end = source.lastIndexOf('\n\n', from - 2)
  let cut = 0
  while (end > floor) {
    const sep = source.lastIndexOf('\n\n', end - 1)
    if (sep < 0) break
    const first = sep + 2
    if (
      first >= floor &&
      /[A-Za-z\u4e00-\u9fff]/.test(source.charAt(first)) &&
      source.indexOf('\n', first) === end
    ) {
      cut = first
      break
    }
    end = sep
  }
  if (!cut) return 0
  // HTML, front matter and fences can cross blanks. Admit only plain
  // top-level backtick fences with unequivocal open and close lines.
  // Reject even literal triples when their role isn't obvious.
  const prefix = source.slice(0, cut)
  if (prefix.includes('<') || prefix.includes('~~~')) return 0
  let inside = false
  for (let pos = prefix.indexOf('```'); pos >= 0; pos = prefix.indexOf('```', pos + 3)) {
    if (pos > 0 && prefix[pos - 1] !== '\n') return 0
    if (inside) {
      if (prefix[pos + 3] !== '\n') return 0
    } else {
      if (pos !== 0 && prefix[pos - 2] !== '\n') return 0
      const eol = prefix.indexOf('\n', pos + 3)
      if (eol < 0 || !/^[A-Za-z0-9_-]*$/.test(prefix.slice(pos + 3, eol))) return 0
    }
    inside = !inside
  }
  return inside ? 0 : cut
}
