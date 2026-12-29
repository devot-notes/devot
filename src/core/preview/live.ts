// The open note's live preview as the core worker renders it: the pieces, and what the page
// shows beside them (task progress, line count, linked notes), all read from the text off the
// page's thread, which then only posts the text and patches the result in.
import { TreeFragment, type Tree } from '@lezer/common'
import { frontMatterEnd, hasIndentedTask, footnoteParser, tasksIn } from '../extract'
import { sameFence, type Fence } from '../fences'
import { noteEmbeds, noteLinks } from '../links'
import type { TaskProgress } from '../tasks'
import { createBlockSplitter, type NoteSplit } from './blocks'
import { PIECE_LENGTH, type PreviewBatch, type PreviewPiece } from './index'
import type { NoteLinkTarget, PreviewOptions } from './registry'

export interface LivePreview {
  pieces: PreviewPiece[]
  partial?: boolean
  tasks: TaskProgress
  lines: number
  /** The notes the text links to, sorted. */
  links: string[]
}

type Targets = Readonly<Record<string, NoteLinkTarget>>

export interface LivePreviewSources {
  renderHead?: (
    markdown: string,
    options: PreviewOptions,
    known: readonly string[],
    characters: number,
  ) => Promise<PreviewBatch>
  renderPieces: (
    markdown: string,
    options: PreviewOptions,
    known: readonly string[],
  ) => Promise<PreviewPiece[]>
  /** `embeds`, a subset of `ids`, also carry the bodies they show. */
  linkTargets: (ids: readonly string[], embeds: readonly string[]) => Promise<Targets>
  onTargetsFailed: () => void
  /** A reader of the splitter `renderPieces` cuts with (`shareSplitter`), so a text is cut once. */
  split?: (markdown: string) => NoteSplit
}

/** Link targets asked for at once by different previews (scopes) kept before the oldest is dropped. */
const KEPT_TARGETS = 8

function newlines(text: string): number {
  let count = 0
  for (let at = text.indexOf('\n'); at >= 0; at = text.indexOf('\n', at + 1)) count += 1
  return count
}

interface TaskSyntax {
  start: number
  blocks: number
  tree: Tree
}

const TASK_SYNTAX_IDLE_MS = 1500

/** Reuse only a contiguous prefix and suffix of the previous note. The parser
 * works on the whole body without front matter, so all positions are relative
 * to the body start. Lezer decides whether each subtree's context still fits. */
function taskFragments(
  previous: TaskSyntax | undefined,
  { blocks, was }: NoteSplit,
  start: number,
  length: number,
) {
  if (!previous || previous.start !== start) return
  let first = 0
  let end = blocks.length
  while (first < end && was[first] === first) first++
  const delta = blocks.length - previous.blocks
  while (end > first && end > delta && was[end - 1] === end - 1 - delta) end--
  const from = Math.max(0, blocks[first] ? blocks[first]!.offset - start : length)
  const toB = blocks[end] ? blocks[end]!.offset - start : length
  const toA = toB + previous.tree.length - length
  if (from > toA || from > toB || (from === 0 && toB === length)) return
  return TreeFragment.applyChanges(TreeFragment.addTree(previous.tree), [
    { fromA: from, fromB: from, toA, toB },
  ])
}

type BlockTasks = TaskProgress & { fence: Fence | undefined; after: Fence | undefined }

/**
 * A note's task progress and line count, read again after an edit only from the pieces it
 * changed: each piece's tasks are kept with the code fence open where it starts.
 */
export function createSplitFacts(
  split: (markdown: string) => NoteSplit,
): (markdown: string) => { tasks: TaskProgress; lines: number } {
  let before: (BlockTasks | undefined)[] = []
  let syntax: TaskSyntax | undefined
  let release: ReturnType<typeof setTimeout> | undefined
  const forget = () => {
    syntax = undefined
    release = undefined
  }
  return (markdown) => {
    const previous = syntax
    if (release !== undefined) {
      clearTimeout(release)
      forget()
    }
    const current = split(markdown)
    const { blocks, was } = current
    const start = frontMatterEnd(markdown)
    const last = blocks.at(-1)!
    const lines = last.line + newlines(last.text)
    const counted: (BlockTasks | undefined)[] = []
    let fence: Fence | undefined
    let done = 0
    let total = 0
    for (const [i, { text, offset }] of blocks.entries()) {
      const end = offset + text.length
      if (end <= start) {
        counted.push(undefined)
        continue
      }
      const kept = start <= offset ? before[was[i]!] : undefined
      let found = kept && sameFence(kept.fence, fence) ? kept : undefined
      if (!found) {
        const body = start > offset ? text.slice(start - offset) : text
        // Cuts fall on line boundaries. Only pieces without ambiguous indentation
        // are cached, since a nested list may need context from an earlier piece.
        if (hasIndentedTask(body)) {
          before = []
          // Keep only the latest tree during a burst of typing. A long idle
          // note (or a closed preview) should not retain a second syntax tree.
          const read = tasksIn(markdown.slice(start), undefined, undefined, (normalized) => {
            const tree = footnoteParser.parse(
              normalized,
              taskFragments(previous, current, start, normalized.length),
            )
            syntax = { start, blocks: blocks.length, tree }
            release = setTimeout(forget, TASK_SYNTAX_IDLE_MS)
            return tree
          })
          return { tasks: { done: read.done, total: read.total }, lines }
        }
        const read = tasksIn(body, fence)
        found = { done: read.done, total: read.total, fence, after: read.fence }
      }
      counted.push(start <= offset ? found : undefined)
      done += found.done
      total += found.total
      fence = found.after
    }
    before = counted
    return { tasks: { done, total }, lines }
  }
}

/**
 * `scope` names whose link targets may be reused: the targets are asked for again when the scope
 * or the set of linked notes changes (the page changes its scope when another note opens or a
 * linked note changes). Targets that fail are not kept, and the pieces render without them.
 */
export function createLivePreviewRenderer(
  sources: LivePreviewSources,
): (
  markdown: string,
  options: Omit<PreviewOptions, 'noteLinks'>,
  known: readonly string[],
  scope: string,
  headCharacters?: number,
) => Promise<LivePreview> {
  const kept = new Map<string, Promise<Targets | undefined>>()
  const facts = createSplitFacts(sources.split ?? createBlockSplitter(PIECE_LENGTH))

  const targetsFor = (
    ids: string[],
    embeds: string[],
    scope: string,
  ): Promise<Targets | undefined> => {
    if (ids.length === 0) return Promise.resolve({})
    const key = `${scope}\u0000${ids.join(' ')}\u0000${embeds.join(' ')}`
    const known = kept.get(key)
    if (known) {
      kept.delete(key)
      kept.set(key, known)
      return known
    }
    const asked = sources.linkTargets(ids, embeds).catch(() => {
      sources.onTargetsFailed()
      kept.delete(key)
      return undefined
    })
    kept.set(key, asked)
    for (const oldest of kept.keys()) {
      if (kept.size <= KEPT_TARGETS) break
      kept.delete(oldest)
    }
    return asked
  }

  return async (markdown, options, known, scope, headCharacters) => {
    const links = noteLinks(markdown)
    // An embed is a note link too: a note that links none is not searched again for embeds.
    const targets = await targetsFor(links, links.length > 0 ? noteEmbeds(markdown) : [], scope)
    const prepared = targets ? { ...options, noteLinks: targets } : options
    if (headCharacters !== undefined && sources.renderHead) {
      const batch = await sources.renderHead(markdown, prepared, known, headCharacters)
      return { ...batch, ...facts(markdown), links }
    }
    const pieces = await sources.renderPieces(markdown, prepared, known)
    return { pieces, ...facts(markdown), links }
  }
}
