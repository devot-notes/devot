import { countOf } from './format'
import { currentLocale, format, t } from './i18n'
import { Notice } from './Notices'

export function BatchNotice(props: {
  failed: number
  total: number
  conflicts: number
  onDismiss: () => void
}) {
  const locale = currentLocale()
  const count = new Intl.NumberFormat(locale)
  const other = props.failed - props.conflicts
  const failure = [
    props.conflicts
      ? countOf(props.conflicts, locale, 'batch.conflictOne', 'batch.conflictOther')
      : undefined,
    other ? countOf(other, locale, 'batch.failedOne', 'batch.failedOther') : undefined,
  ]
    .filter(Boolean)
    .join(' ')
  return (
    <Notice
      text={
        props.failed === props.total
          ? failure
          : format(t('batch.partial'), {
              completed: count.format(props.total - props.failed),
              total: count.format(props.total),
              failure,
            })
      }
      onDismiss={props.onDismiss}
    />
  )
}
