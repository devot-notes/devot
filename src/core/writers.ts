// The fields stored alongside a note are validated without opening a document.
import { trimWhitespace } from './text'

export const WRITER_KINDS = ['mcp', 'http', 'aiEdit'] as const
export type WriterKind = (typeof WRITER_KINDS)[number]

export const MAX_WRITER_NAME_CHARS = 100
/** The most `agent_writes` rows a note sends to storage, the newest (note_put refuses more). */
export const MAX_AGENT_WRITE_ROWS = 10_000

/** 64 random bits in base64url. */
export const AUTHORSHIP_ID = /^[A-Za-z0-9_-]{11}$/

/** One session of one client. */
export interface Writer {
  session: string
  kind: WriterKind
  name: string
  /** The HLC node ID of the process that wrote. */
  process: string
}

/** What storage's derived `agent_writes` index holds of a write. */
export interface AgentWriteRow {
  writeId: string
  kind: WriterKind
  name: string
  at: number
  created: boolean
}

const B64URL = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'

export function newAuthorshipId(
  random: (length: number) => Uint8Array = (n) => crypto.getRandomValues(new Uint8Array(n)),
): string {
  let out = ''
  let value = 0
  let bits = 0
  for (const byte of random(8)) {
    value = ((value << 8) | byte) & 0x3fff
    bits += 8
    while (bits >= 6) {
      bits -= 6
      out += B64URL[(value >> bits) & 63]
    }
  }
  return out + B64URL[(value << (6 - bits)) & 63]
}

// Control, line and paragraph separators, and the bidirectional controls that could make a name
// read as another. The Rust store refuses the same (valid_writer_name), and a
// lone surrogate, which no Rust string holds.
const UNSHOWN = /[\p{Cc}\p{Cs}\u2028\u2029\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]+/gu

const HAS_UNSHOWN = new RegExp(UNSHOWN.source, 'u')

/** Storage refuses a name cleanWriterName could not give. */
export function validWriterName(name: string): boolean {
  return [...name].length <= MAX_WRITER_NAME_CHARS && !HAS_UNSHOWN.test(name)
}

/** One line without control characters, at most MAX_WRITER_NAME_CHARS code points. */
export function cleanWriterName(name: string): string {
  const line = trimWhitespace(name.replace(UNSHOWN, ' ').replace(/\s+/g, ' '))
  const chars = [...line]
  return chars.length > MAX_WRITER_NAME_CHARS
    ? trimWhitespace(chars.slice(0, MAX_WRITER_NAME_CHARS).join(''))
    : line
}

export function newWriter(kind: WriterKind, name: string, process: string): Writer {
  return {
    session: newAuthorshipId(),
    kind,
    name: cleanWriterName(name),
    process,
  }
}
