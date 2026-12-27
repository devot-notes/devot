import { useState } from 'react'
import type { WritingAids } from '../editor/writingAids'
import { titleWithKey } from '../commands/titles'
import { current } from '../focus'
import { t } from '../i18n'
import { ToolIcon } from '../icons/Icon'

export function writingStore(
  storage: Pick<Storage, 'getItem' | 'setItem'> | undefined,
  label: string,
) {
  const key = 'devot.writingAids.' + label
  return {
    load(): WritingAids {
      try {
        const value = storage?.getItem(key)
        return {
          center: value === 'center' || value === 'both',
          paragraph: value === 'paragraph' || value === 'both',
        }
      } catch {
        return { center: false, paragraph: false }
      }
    },
    save({ center, paragraph }: WritingAids) {
      try {
        storage?.setItem(
          key,
          center && paragraph ? 'both' : center ? 'center' : paragraph ? 'paragraph' : 'off',
        )
      } catch {
        console.warn('W_WRITING_AIDS_SAVE_FAILED')
      }
    },
  }
}

/** Keep each window's choices even when it leaves Focus Mode or switches panes. */
export function useWritingTools() {
  const [store] = useState(() => current(writingStore))
  const [options, setOptions] = useState(store.load)
  const toggle = (aid: keyof WritingAids) => {
    const next = { ...options, [aid]: !options[aid] }
    setOptions(next)
    store.save(next)
  }
  const tools = (
    <div
      className="writing-tools segmented"
      role="group"
      aria-label={t('writing.tools')}
      data-tauri-drag-region="false"
    >
      {(['center', 'paragraph'] as const).map((choice) => {
        const label = t(choice === 'center' ? 'writing.center' : 'writing.paragraph')
        return (
          <button
            type="button"
            key={choice}
            className="segment"
            aria-label={label}
            title={t(choice === 'center' ? 'writing.centerTip' : 'writing.paragraphTip')}
            aria-pressed={options[choice]}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => toggle(choice)}
          >
            <ToolIcon name={choice === 'center' ? 'settings.textAppearance' : 'format.highlight'} />
            <span>{label}</span>
          </button>
        )
      })}
    </div>
  )
  return { tools, options }
}

export function FocusToggle({
  active,
  toggle,
  focusEditor,
}: {
  active: boolean
  toggle: () => void
  focusEditor: () => void
}) {
  return (
    <button
      type="button"
      className="tool"
      aria-label={t('mode.focus')}
      title={titleWithKey('mode.focusTitle', 'view.focus')}
      aria-pressed={active}
      onMouseDown={(event) => event.preventDefault()}
      onClick={(event) => {
        toggle()
        if (event.detail > 0 && !active) focusEditor()
      }}
    >
      <ToolIcon name={active ? 'mode.focus.exit' : 'mode.focus'} />
    </button>
  )
}
