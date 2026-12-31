export const pages = ['Atlas', 'Orbit'] as const
export type Page = (typeof pages)[number]
type Note = { revision: number; body: string }
type Snapshot = { version: 1; notes: Record<Page, Note> }

// Trusted host only. No storage handle crosses the read port.
export interface LocalStore {
  read(): Promise<string | null>
  write(snapshot: string): Promise<void>
}

export interface RequestV1 {
  version: number
  source: string
  revision: number
}
// Within one vault history, the same source revision and projection name
// identify the same excerpt across sessions. This is never an access token.
type Claim = { claimId: string; kind: 'source-excerpt'; line: number }
type Evidence = Claim & { version: 1; source: Page; revision: number; excerpt: string }
type Grant = { source: Page; revision: number }
type ProviderV1 = {
  version: 1
  extract: (markdown: string) => string[]
  encode: (line: string) => string
  retrieve: (lines: string[]) => string[]
  consolidate: (lines: string[]) => string[]
  score: (line: string) => number
  project: (line: string) => string
}

// Deterministic first non-heading line. No third-party execution or embeddings.
const baseline: ProviderV1 = {
  version: 1,
  extract: (body) =>
    body
      .split(/\r\n?|\n/)
      .map((line) => line.trim())
      .filter((line) => line && !line.startsWith('#')),
  encode: (line) => line,
  retrieve: (lines) => lines.slice(0, 1),
  consolidate: (lines) => [...new Set(lines)],
  score: (line) => Number(line.length > 0),
  project: (line) => Array.from(line).slice(0, 120).join(''),
}

function derive(body: string, provider: ProviderV1) {
  const candidates = provider.retrieve(provider.extract(body).map(provider.encode))
  const best = provider
    .consolidate(candidates)
    .sort((a, b) => provider.score(b) - provider.score(a))[0]
  return best ? provider.project(best) : null
}

function load(raw: string | null): Snapshot {
  if (raw === null)
    return {
      version: 1,
      notes: {
        Atlas: { revision: 1, body: '# Atlas\nObserve the evening sky.\n\n[[Orbit]]' },
        Orbit: { revision: 1, body: '# Orbit\nCheck the telescope.\n\n[[Atlas]]' },
      },
    }
  const data = JSON.parse(raw)
  if (
    data?.version !== 1 ||
    Object.keys(data).length !== 2 ||
    Object.keys(data.notes).length !== pages.length
  )
    throw Error('schema')
  for (const page of pages) {
    const n = data.notes[page]
    if (
      !n ||
      Object.keys(n).length !== 2 ||
      typeof n.body !== 'string' ||
      !Number.isSafeInteger(n.revision) ||
      n.revision < 1
    )
      throw Error('note')
  }
  return data
}

export async function start(store: LocalStore) {
  let state = load(await store.read())
  let grant: Grant | null = null
  let cache: Evidence | null = null
  let writing = false
  let failed = false
  function revoke() {
    grant = null
    cache = null
  }
  return {
    note: (page: Page) => ({ ...state.notes[page] }),
    revoke,
    allow(source: Page) {
      revoke()
      if (!writing && !failed) grant = { source, revision: state.notes[source].revision }
    },
    // A connection captures a single grant identity. Regrant never reactivates an old port.
    connect() {
      const ticket = grant
      return ({ version, source, revision }: RequestV1): Evidence | null => {
        if (
          !ticket ||
          ticket !== grant ||
          version !== 1 ||
          ticket.source !== source ||
          ticket.revision !== revision ||
          state.notes[ticket.source].revision !== revision
        )
          return null
        if (!cache) {
          const excerpt = derive(state.notes[ticket.source].body, baseline)
          if (!excerpt) return null
          const line =
            state.notes[ticket.source].body
              .split(/\r\n?|\n/)
              .findIndex((row) => row.trim().startsWith(excerpt)) + 1
          if (!line) return null
          cache = {
            version: 1,
            source: ticket.source,
            revision,
            excerpt,
            line,
            kind: 'source-excerpt',
            claimId: ticket.source + '/' + revision + '/lead-v1',
          }
        }
        return { ...cache }
      }
    },
    async save(page: Page, expected: number, body: string) {
      if (
        writing ||
        failed ||
        state.notes[page].revision !== expected ||
        !Number.isSafeInteger(expected + 1)
      )
        return false
      writing = true
      revoke()
      const next: Snapshot = {
        version: 1,
        notes: { ...state.notes, [page]: { revision: expected + 1, body } },
      }
      try {
        await store.write(JSON.stringify(next))
        state = next
        return true
      } catch {
        failed = true
        return false
      } finally {
        writing = false
      }
    },
  }
}
