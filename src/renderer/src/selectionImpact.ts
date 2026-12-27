import { noteCount } from './format'
import { currentLocale, format, t } from './i18n'

/** The action's predicted scope. The core still checks actual state at write time. */
export function selectionImpact(
  action: 'move' | 'add' | 'remove' | 'change' | 'pin' | 'unpin',
  affected: number,
): string {
  if (affected <= 0) return t('selection.noChange')
  return format(t(`selection.${action}`), { notes: noteCount(affected, currentLocale()) })
}
