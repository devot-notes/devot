const fold = (text: string) => text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()

/** Match literal words in any order, including accents and full-width keyboard input. */
export function filterWords(query: string) {
  const terms = fold(query).trim().split(/\s+/)
  return (text: string) => {
    const normalized = fold(text)
    return terms.every((term) => normalized.includes(term))
  }
}
