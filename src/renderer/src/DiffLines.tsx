import type { DiffBlock } from '../../core/diff'
import { countOf } from './format'
import { currentLocale } from './i18n'

export function DiffLines({
  blocks,
  current,
}: {
  blocks: readonly DiffBlock[]
  current?: { start: number; end: number } | undefined
}) {
  const locale = currentLocale()
  return (
    <div className="diff">
      {blocks.map((block, i) =>
        block.kind === 'skipped' ? (
          <div key={i} className="diff-skipped">
            {countOf(block.count, locale, 'history.skippedOne', 'history.skippedOther')}
          </div>
        ) : (
          <div
            key={i}
            className={`diff-line diff-${block.kind}`}
            data-current={current && i >= current.start && i < current.end ? '' : undefined}
          >
            <span className="diff-mark" aria-hidden="true">
              {block.kind === 'added' ? '+' : block.kind === 'removed' ? '−' : ''}
            </span>
            {block.kind === 'added' ? (
              <ins>{block.text}</ins>
            ) : block.kind === 'removed' ? (
              <del>{block.text}</del>
            ) : (
              <span>{block.text}</span>
            )}
          </div>
        ),
      )}
    </div>
  )
}
