interface Candidate {
  id: string
  kind: string
  title: string
  tagIds: string[]
}
interface Visible {
  notes: Candidate[]
  edges: { source: number; target: number; kind: string }[]
}

function terms(title: string) {
  const tokens = new Set<string>()
  for (const [word] of title
    .slice(0, 256)
    .normalize('NFKC')
    .toLowerCase()
    .matchAll(/\p{Script=Han}+|[\p{L}]{3,}/gu)) {
    if (/^\p{Script=Han}/u.test(word)) {
      const letters = [...word]
      for (let i = 1; i < letters.length; i++) tokens.add(letters.slice(i - 1, i + 1).join(''))
    } else if (!['the', 'and', 'for', 'with', 'from'].includes(word)) tokens.add(word)
  }
  return tokens
}

// Work only on the bounded graph snapshot. No body reads or all-pairs comparisons.
export function suggestions({ notes, edges }: Visible, id: string) {
  const focus = notes.findIndex((n) => n.id === id && n.kind === 'note')
  const source = notes[focus]
  if (!source) return []
  const tags = new Set(source.tagIds)
  const words = terms(source.title)
  const direct = new Set<number>([focus])
  const neighbours = new Set<number>()
  for (const edge of edges) {
    const other =
      edge.source === focus ? edge.target : edge.target === focus ? edge.source : undefined
    if (other === undefined) continue
    direct.add(other)
    if (edge.kind === 'link' && notes[other]?.kind === 'note') neighbours.add(other)
  }
  const shared = new Map<number, number>()
  for (const { source: a, target: b, kind } of edges) {
    if (kind !== 'link') continue
    if (neighbours.has(a)) shared.set(b, (shared.get(b) ?? 0) + 1)
    if (neighbours.has(b)) shared.set(a, (shared.get(a) ?? 0) + 1)
  }
  return notes
    .flatMap((note, i) => {
      if (note.kind !== 'note' || direct.has(i)) return []
      const mutual = shared.get(i) ?? 0
      const common = note.tagIds.filter((tag) => tags.has(tag)).length
      const overlap = words.size
        ? [...terms(note.title)].filter((word) => words.has(word)).length
        : 0
      const score = mutual * 4 + common * 2 + Math.min(3, overlap)
      return score ? [{ id: note.id, title: note.title, mutual, tags: common, score }] : []
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, 5)
}
