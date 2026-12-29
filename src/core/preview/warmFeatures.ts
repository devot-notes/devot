import { MAX_HEAD_CHARS, type StorageAdapter } from '../storage'
import { clipChars } from '../text'

export const MAX_WARM_LANGUAGES = 12
/** About a screen of the note list: the notes most likely opened next. */
export const WARM_NOTES = 20

/** Limit both the worker message and the scan. clipChars needs at most two UTF-16 units per character. */
export function warmText(text: string): string {
  return text.length <= MAX_HEAD_CHARS
    ? text
    : clipChars(text.slice(0, MAX_HEAD_CHARS * 2), MAX_HEAD_CHARS)
}

/** What a window warms before the first preview: code languages, math and emoji. */
export interface WarmFeatures {
  languages: string[]
  math: boolean
  emoji: boolean
}

// Any indent and quote marks, so fences in lists and quotes count too.
const FENCE = /^(?:[ \t]*>)*[ \t]*(?:`{3,}|~{3,})[ \t]*([^\s`{]+)/gm
// A `$` pair with no space inside either end, so prices such as `$5 and $10` are not math.
const MATH = /\$\$|\$[^\s$](?:[^$\n]*?[^\s$])?\$(?!\d)/
const EMOJI = /:[\w+-]+:/

/** The first word of each fence's info string in order of first use, and whether math or emoji appear. */
export function warmFeatures(markdowns: readonly string[]): WarmFeatures {
  const languages = new Set<string>()
  let math = false
  let emoji = false
  for (const markdown of markdowns) {
    for (const [, name] of markdown.matchAll(FENCE)) {
      if (languages.size === MAX_WARM_LANGUAGES) break
      languages.add(name!.toLowerCase())
    }
    math ||= MATH.test(markdown)
    emoji ||= EMOJI.test(markdown)
  }
  return { languages: [...languages], math, emoji }
}

/**
 * Sample the open note and a screen of listed notes without copying their full bodies across
 * the storage and worker boundaries. Features further down load normally on demand.
 */
export async function libraryWarmFeatures(
  storage: Pick<StorageAdapter, 'getHeads'>,
  openText: string,
  listed: readonly string[],
): Promise<WarmFeatures> {
  const heads =
    listed.length === 0 ? [] : await storage.getHeads(listed.slice(0, WARM_NOTES), 'preview')
  return warmFeatures([warmText(openText), ...heads.map((row) => row.head)])
}
