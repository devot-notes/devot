import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { DiffBlock } from '../../core/diff'
import { writeClipboardText } from './clipboard'
import { DiffLines } from './DiffLines'
import { HistorySteps } from './HistoryTools'
import { currentLocale, format, t } from './i18n'
import { formatNumber } from './format'

const PAGE = 200

interface Passage {
  start: number
  end: number
  oldLine: number
  newLine: number
  removed: number
  added: number
}

/** A replacement's removed and added lines belong to one change, even across pages. */
function changedPassages(blocks: readonly DiffBlock[]) {
  const result: Passage[] = []
  let oldLine = 1
  let newLine = 1
  for (let i = 0; i < blocks.length; i++) {
    const block = blocks[i]!
    if (block.kind === 'skipped' || block.kind === 'same') {
      const count = block.kind === 'skipped' ? block.count : 1
      oldLine += count
      newLine += count
      continue
    }
    let passage = result.at(-1)
    if (passage?.end !== i) {
      passage = { start: i, end: i, oldLine, newLine, removed: 0, added: 0 }
      result.push(passage)
    }
    passage.end++
    if (block.kind === 'removed') {
      passage.removed++
      oldLine++
    } else {
      passage.added++
      newLine++
    }
  }
  return result
}

function originalLines(blocks: readonly DiffBlock[], passage: Passage) {
  const lines: string[] = []
  for (let i = passage.start; i < passage.end; i++) {
    const block = blocks[i]!
    if (block.kind === 'removed') lines.push(block.text)
  }
  // A deleted blank line is a line break, not an empty clipboard.
  return lines.every((line) => line === '') ? '\n'.repeat(lines.length) : lines.join('\n')
}

/** Mounted for one comparison. Dropping the comparison also cancels a late clipboard read. */
export function HistoryComparison({
  blocks,
  readVersion,
  busy,
  empty,
}: {
  blocks: readonly DiffBlock[]
  readVersion: () => Promise<string>
  busy: boolean
  empty: boolean
}) {
  const passages = useMemo(() => changedPassages(blocks), [blocks])
  const [cursor, setCursor] = useState({ page: 0, index: 0, jump: false })
  const [copy, setCopy] = useState<'busy' | 'copied' | 'failed'>()
  const region = useRef<HTMLElement>(null)
  const mounted = useRef(false)
  const offset = cursor.page * PAGE
  const current = passages[cursor.index]
  const active =
    current && current.start < offset + PAGE && current.end > offset
      ? { start: current.start - offset, end: current.end - offset }
      : undefined
  const changed = passages.length > 0
  const copying = copy === 'busy'
  const locale = currentLocale()
  const range = (first: number, count: number) =>
    count === 1
      ? formatNumber(first, locale)
      : formatNumber(first, locale) + '–' + formatNumber(first + count - 1, locale)

  useLayoutEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])
  useLayoutEffect(() => {
    if (!region.current) return
    if (cursor.jump)
      region.current.querySelector('[data-current]')?.scrollIntoView({ block: 'nearest' })
    else region.current.scrollTop = 0
  }, [cursor])

  const jump = (index: number) => {
    setCopy(undefined)
    setCursor({ page: Math.floor(passages[index]!.start / PAGE), index, jump: true })
  }
  const turn = (page: number) => {
    setCopy(undefined)
    const index = passages.findIndex((item) => item.end > page * PAGE)
    setCursor({ page, index: index < 0 ? passages.length - 1 : index, jump: false })
  }

  const copyText = async (version: boolean) => {
    if (copying || busy || (!version && !current?.removed)) return
    setCopy('busy')
    try {
      const text = version ? await readVersion() : originalLines(blocks, current!)
      if (!mounted.current) return
      await writeClipboardText(text)
      if (mounted.current) setCopy('copied')
    } catch {
      if (mounted.current) setCopy('failed')
    }
  }

  return (
    <div className="history-comparison">
      <p className="sheet-detail">
        {t(changed ? 'history.since' : 'history.noChanges')}{' '}
        {current && active && (
          <span className="history-lines" aria-live="polite">
            {[
              current.removed
                ? format(t('history.versionLines'), {
                    range: range(current.oldLine, current.removed),
                  })
                : undefined,
              current.added
                ? format(t('history.currentLines'), {
                    range: range(current.newLine, current.added),
                  })
                : undefined,
            ]
              .filter(Boolean)
              .join(' → ')}
          </span>
        )}
      </p>
      <div className="history-review-actions">
        <HistorySteps
          index={cursor.index}
          total={passages.length}
          label="history.changeIndex"
          previous="history.previousChange"
          next="history.nextChange"
          onStep={jump}
          busy={copying || busy}
        />
        {changed && (
          <button
            className="button"
            type="button"
            disabled={!active || !current?.removed || copying || busy}
            onClick={() => void copyText(false)}
          >
            {t('history.copyOriginal')}
          </button>
        )}
        <button
          className="button"
          type="button"
          disabled={empty || copying || busy}
          onClick={() => void copyText(true)}
        >
          {t('history.copyVersion')}
        </button>
        {copy === 'failed' ? (
          <span className="sheet-error" role="alert">
            {t('history.copyFailed')}
          </span>
        ) : copy === 'copied' ? (
          <span role="status">{t('history.copied')}</span>
        ) : null}
      </div>
      <section className="history-diff" ref={region} aria-label={t('history.changes')} tabIndex={0}>
        {changed && <DiffLines blocks={blocks.slice(offset, offset + PAGE)} current={active} />}
      </section>
      <HistorySteps
        index={cursor.page}
        total={Math.ceil(blocks.length / PAGE)}
        label="history.page"
        previous="history.previousPage"
        next="history.nextPage"
        onStep={turn}
        busy={copying || busy}
      />
    </div>
  )
}
