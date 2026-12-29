import type { Nodes } from 'mdast'
import { frontMatterEnd } from '../frontMatterHead'
import { isHtmlDocument } from '../htmlDocument'
import { UUID_V7 } from '../ids'
import { linkContext, noteUri } from '../links'
import type { NoteSummary } from '../storage'
import { TEMPLATES_BOOK_ID } from '../templatesBook'
import { clipChars } from '../text'
import type { NoteContext } from './context'
import type { Kernel } from './kernel'
import { dirty } from './records'
import type { LinkSource, NoteService } from './types'

const BLOCK_CHARS = 4096
const LABEL_LIMIT = 150
const ID_OFFSET = noteUri('').length

// The index also sees URLs in code, metadata, embeds and ordinary text.
// A repair only rewrites the destination of a single inline Markdown link.
async function explicitDestination(body: string, targetId: string) {
  const uri = noteUri(targetId)
  const bom = body.charCodeAt(0) === 0xfeff ? 1 : 0
  const markdown = body.slice(bom)
  if (
    !body.includes(uri) ||
    isHtmlDocument(body) ||
    (/^---[ \t]*[\r\n]/.test(markdown) && !frontMatterEnd(markdown))
  )
    return null
  const { parseMarkdown } = await import('../frontMatter')
  function find(node: Nodes, base: number): ReturnType<typeof linkContext> {
    if (node.type === 'link') {
      if (node.url !== uri && !node.url.startsWith(uri + '#') && !node.url.startsWith(uri + '?'))
        return null
      const from = node.position?.start.offset
      const to = node.position?.end.offset
      if (from === undefined || to === undefined || body[base + from] !== '[') return null
      const start = base + from
      const end = base + to
      // A label or optional title may itself contain the same URL. Anchor the
      // edit to the parser's label boundary and verify the raw prefix there.
      const close = base + (node.children.at(-1)?.position?.end.offset ?? from + 1)
      if (!body.startsWith('](', close)) return null
      let at = close + 2
      while (at < end && /[ \t\r\n]/.test(body[at]!)) at++
      if (body[at] === '<') at++
      if (!body.startsWith(uri, at) || !/[>#?) \t\r\n]/.test(body.charAt(at + uri.length)))
        return null
      const label = clipChars(
        body.slice(start + 1, Math.min(close, start + 1 + 2 * LABEL_LIMIT)),
        LABEL_LIMIT,
      )
      return linkContext(body, targetId, { at, start, end, label })
    }
    if ('children' in node) {
      for (const child of node.children) {
        const found = find(child, base)
        if (found) return found
      }
    }
    return null
  }
  // A definition elsewhere can turn a label into a reference, changing which
  // inline links exist. Otherwise only parse pieces containing this address.
  if (markdown.length <= BLOCK_CHARS || markdown.includes(']:'))
    return find(parseMarkdown(markdown), bom)
  const { splitBlocks } = await import('../preview/blocks')
  for (const { text, offset } of splitBlocks(markdown, BLOCK_CHARS)) {
    if (!text.includes(uri)) continue
    // Only the first piece can start with YAML front matter.
    const prefix = offset ? '\n' : ''
    const found = find(parseMarkdown(prefix + text), bom + offset - prefix.length)
    if (found) return found
  }
  return null
}

function visible(note: NoteSummary | undefined, scope?: readonly string[]): note is NoteSummary {
  return (
    !!note &&
    note.bookId !== TEMPLATES_BOOK_ID &&
    (!scope || (!!note.bookId && scope.includes(note.bookId)))
  )
}

function matches(current: LinkSource, expected: LinkSource) {
  return (
    current.noteId === expected.noteId &&
    current.targetId === expected.targetId &&
    current.bookId === expected.bookId &&
    current.bodyVersion === expected.bodyVersion &&
    current.at === expected.at &&
    current.label === expected.label &&
    current.before === expected.before &&
    current.after === expected.after
  )
}

function changed(): never {
  throw new Error('E_GRAPH_LINK_CHANGED')
}

export function graphRepairMethods(
  ctx: NoteContext,
  k: Kernel,
): Pick<NoteService, 'missingLinkSource' | 'repairGraphLink' | 'undoGraphRepair'> {
  const { bodies, summaries, using } = k.memory
  const repairs = new Map<string, { source: LinkSource; newTargetId: string }>()

  async function inspect(
    noteId: string,
    targetId: string,
    scope?: readonly string[],
    replacement?: string,
  ) {
    if (!UUID_V7.test(noteId) || !UUID_V7.test(targetId) || noteId === targetId) return null
    if (
      replacement !== undefined &&
      (!UUID_V7.test(replacement) || replacement === noteId || replacement === targetId)
    )
      return null
    const rows = await summaries(replacement ? [noteId, targetId, replacement] : [noteId, targetId])
    // Check presence before applying the workspace filter. Private notes in
    // another notebook must never be mistaken for missing destinations.
    if (rows.some((row) => row.id === targetId)) return null
    const from = rows.find((row) => row.id === noteId)
    const target = rows.find((row) => row.id === replacement)
    if (!visible(from, scope) || (replacement !== undefined && !visible(target, scope))) return null
    const [body] = await bodies([noteId])
    const live = ctx.live.get(noteId)
    if (
      !body ||
      (live &&
        (live.gone ||
          dirty(live) ||
          live.changes !== live.storedChanges ||
          live.record.bodyVersion !== from.bodyVersion ||
          live.record.bookId !== from.bookId))
    )
      return null
    const hit = await explicitDestination(body.bodyMd, targetId)
    if (!hit) return null
    const source = { ...hit, noteId, targetId, bookId: from.bookId, bodyVersion: from.bodyVersion }
    return { source, target }
  }

  return {
    async missingLinkSource(noteId, targetId, scope) {
      return (await inspect(noteId, targetId, scope).catch(changed))?.source ?? null
    },
    async repairGraphLink(expected, newTargetId, scope) {
      const current = await inspect(expected.noteId, expected.targetId, scope, newTargetId).catch(
        changed,
      )
      if (!current?.target || !matches(current.source, expected)) changed()
      const { source, target } = current
      const guard = {
        targetId: target.id,
        targetVersion: target.bodyVersion,
        targetTitle: target.title,
        targetBookId: target.bookId,
        missingId: source.targetId,
      }
      return using(source.noteId, async (note) => {
        const to = ctx.live.get(target.id)
        if (
          note.record.bookId !== source.bookId ||
          (to &&
            (to.gone ||
              to.record.bookId !== target.bookId ||
              to.record.title !== target.title ||
              to.record.bodyVersion !== target.bodyVersion))
        )
          changed()
        const delta = await k.saving.spliceReviewed(
          note,
          source.bodyVersion,
          source.at + ID_OFFSET,
          source.targetId,
          target.id,
          guard,
        )
        repairs.delete(source.noteId)
        repairs.set(source.noteId, { source: structuredClone(source), newTargetId: target.id })
        if (repairs.size > 100) repairs.delete(repairs.keys().next().value!)
        await k.versions.settled()
        return delta
      }).catch(changed)
    },
    async undoGraphRepair(expected, newTargetId) {
      const action = repairs.get(expected.noteId)
      if (!action || action.newTargetId !== newTargetId || !matches(action.source, expected))
        changed()
      const { source } = action
      const [stored] = await summaries([source.noteId]).catch(changed)
      if (stored?.bodyVersion !== source.bodyVersion + 1 || stored.bookId !== source.bookId)
        changed()
      return using(source.noteId, async (note) => {
        if (action !== repairs.get(source.noteId) || note.record.bookId !== source.bookId) changed()
        const delta = await k.saving.spliceReviewed(
          note,
          source.bodyVersion + 1,
          source.at + ID_OFFSET,
          newTargetId,
          source.targetId,
        )
        if (action === repairs.get(source.noteId)) repairs.delete(source.noteId)
        await k.versions.settled()
        return delta
      }).catch(changed)
    },
  }
}
