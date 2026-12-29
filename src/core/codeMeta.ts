// Fenced code blocks carry metadata in their info string:
//   ```ts line=10-20 commit=a1b2c3d url="https://github.com/o/r/blob/main/a.ts#L10-L20"
// The preview reads it to number lines and name the source; the paste chooser writes it.

export interface FenceInfo {
  head: string
  meta: ReadonlyMap<string, string>
}

const PAIR = /([A-Za-z][\w-]*)=(?:"([^"]*)"|'([^']*)'|(\S*))/y
const WORD = /\S+/y

function fenceHead(info: string): string {
  const text = info.trimStart()
  // A fence with no language can start straight with a pair.
  return /^[A-Za-z][\w-]*=/.test(text) ? '' : /^\S*/.exec(text)![0]
}

/** The language as typed, without the optional colon and filename. */
export function fenceLanguageWord(info: string): string {
  const head = fenceHead(info)
  const colon = head.indexOf(':')
  return colon < 0 ? head : head.slice(0, colon)
}

/** Words that are not pairs (`{1,3}`) are skipped. A first word that is a pair (no language) belongs to the pairs. */
export function tokenizeFenceInfo(info: string): FenceInfo {
  const text = info.trim()
  const head = fenceHead(text)
  const meta = new Map<string, string>()
  let at = head.length
  while (at < text.length) {
    if (/\s/.test(text.charAt(at))) {
      at += 1
      continue
    }
    PAIR.lastIndex = at
    const pair = PAIR.exec(text)
    if (pair) {
      const key = (pair[1] ?? '').toLowerCase()
      if (!meta.has(key)) meta.set(key, pair[2] ?? pair[3] ?? pair[4] ?? '')
      at = PAIR.lastIndex
      continue
    }
    WORD.lastIndex = at
    at = WORD.exec(text) ? WORD.lastIndex : text.length
  }
  return { head, meta }
}

export interface LineRange {
  start: number
  end: number | null
}

const MAX_LINE = 10_000_000

export function parseLineRange(value: string): LineRange | null {
  const match = /^(\d{1,8})(?:-(\d{1,8}))?$/.exec(value.trim())
  if (!match) return null
  const start = Number(match[1])
  const end = match[2] === undefined ? null : Number(match[2])
  if (start < 1 || start > MAX_LINE) return null
  if (end !== null && (end < start || end > MAX_LINE)) return null
  return { start, end: end === start ? null : end }
}

const MAX_URL = 2048

export function httpsUrl(value: string): string | null {
  if (value.length > MAX_URL || !/^https:\/\/[^\s<>"]+$/i.test(value)) return null
  try {
    return new URL(value).protocol === 'https:' ? value : null
  } catch {
    return null
  }
}

const GITHUB_ITEM =
  /^https:\/\/github\.com\/([A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?\/[A-Za-z0-9_.-]+)\/(issues|pull)\/[1-9]\d*\/?(?:#(?:issuecomment-|issue-|discussion_r|pullrequestreview-)[1-9]\d*)?$/

/** Only canonical addresses can be written verbatim into a card's quoted src. */
export function parseGithubItemUrl(url: string) {
  if (url.length > MAX_URL) return null
  const [, repo, kind] = GITHUB_ITEM.exec(url) ?? []
  if (!repo || !kind || new URL(url).href !== url) return null
  return { repo, kind }
}

export interface GithubBlob {
  owner: string
  repo: string
  ref: string
  path: string
  lines: LineRange | null
  isCommit: boolean
}

const BLOB =
  /^https:\/\/github\.com\/([^/?#]+)\/([^/?#]+)\/blob\/([^/?#]+)\/([^?#]+)(?:\?[^#]*)?(?:#(.*))?$/i
const FRAGMENT = /^L(\d{1,8})(?:C\d+)?(?:-L(\d{1,8})(?:C\d+)?)?$/

export function parseGithubBlobUrl(url: string): GithubBlob | null {
  if (!httpsUrl(url)) return null
  const match = BLOB.exec(url)
  if (!match) return null
  const [, owner, repo, ref, path, hash] = match
  if (!owner || !repo || !ref || !path) return null
  let lines: LineRange | null = null
  const frag = hash === undefined ? null : FRAGMENT.exec(hash)
  if (frag) lines = parseLineRange(frag[2] ? `${frag[1]}-${frag[2]}` : (frag[1] ?? ''))
  return { owner, repo, ref, path, lines, isCommit: /^[0-9a-f]{40}$/i.test(ref) }
}

export function withoutHash(url: string): string {
  const at = url.indexOf('#')
  return at < 0 ? url : url.slice(0, at)
}
