import { isMap, parseDocument } from 'yaml'
import { frontMatterBoundary, frontMatterHead } from './frontMatterHead'

/** Replace just the fenced prefix, including its line break. Loaded on save, never on typing. */
export function propertyReplacement(expected: string, draft: string): string | null {
  if (!draft.trim()) return expected ? '' : null
  const bounds = frontMatterBoundary(expected)
  if (expected && bounds?.bodyStart !== expected.length) return null
  const eol = expected.includes('\r\n') ? '\r\n' : '\n'
  const lines = expected.slice(0, bounds?.end).split(/\r?\n/)
  const open = bounds ? lines[0]! : '---'
  const close = bounds ? lines.at(-1)! : '---'
  const head = [open, draft.replace(/\r\n?|\n/g, eol), close].join(eol)
  if (frontMatterHead(head) !== head) return null
  const doc = parseDocument(draft, { schema: 'failsafe' })
  if (doc.errors.length || doc.warnings.length || (doc.contents && !isMap(doc.contents)))
    return null
  return head + (bounds ? expected.slice(bounds.end) : eol)
}
