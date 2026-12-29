import { useState, useEffect, useLayoutEffect, useRef, type DragEvent } from 'react'
import { displayTitle, useHeadlines, type HeadlineLoader } from '../headlines'
import { format, t } from '../i18n'
import { Icon } from '../icons/Icon'
import { DRAG_NOTE, DRAG_TEMPLATE } from '../dragData'
import type { NoteTabs } from './useNoteTabs'
import './noteTabs.css'

const DRAG_TAB = 'application/x-devot-tab'
const dragOver = (event: DragEvent) => {
  const data = event.dataTransfer
  if (data.types.includes(DRAG_TEMPLATE)) return
  if (data.types.includes(DRAG_TAB) || data.types.includes(DRAG_NOTE)) {
    event.preventDefault()
    data.dropEffect = data.types.includes(DRAG_TAB) ? 'move' : 'copy'
  }
}
const dropId = (event: DragEvent) => {
  const data = event.dataTransfer
  if (data.types.includes(DRAG_TEMPLATE)) return ''
  const id = data.getData(DRAG_TAB) || data.getData(DRAG_NOTE)
  if (id) event.preventDefault()
  return id
}

export function NoteTabBar({
  tabs,
  selected,
  load,
}: {
  tabs: NoteTabs
  selected: string | undefined
  load: HeadlineLoader | undefined
}) {
  const headlines = useHeadlines(load, tabs.notes)
  const bar = useRef<HTMLDivElement>(null)
  const [dragging, setDragging] = useState(false)
  useEffect(() => {
    const start = (event: globalThis.DragEvent) => {
      const data = event.dataTransfer
      const id = data?.getData(DRAG_NOTE)
      if (id && !id.includes('\n') && !data?.types.includes(DRAG_TEMPLATE)) setDragging(true)
    }
    const end = () => setDragging(false)
    document.addEventListener('dragstart', start)
    document.addEventListener('dragend', end, true)
    document.addEventListener('drop', end, true)
    return () => {
      document.removeEventListener('dragstart', start)
      document.removeEventListener('dragend', end, true)
      document.removeEventListener('drop', end, true)
    }
  }, [])
  useLayoutEffect(() => {
    if (!selected || !tabs.notes.length) return
    bar.current
      ?.querySelector('[aria-current=true]')
      ?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [selected, tabs.notes.length])
  if (dragging && tabs.enabled)
    return (
      <div className="note-tabs">
        {(['openTab', 'openBeside'] as const).map((action) => (
          <div
            key={action}
            className="note-tab-drop"
            onDragOver={dragOver}
            onDrop={(event) => {
              const source = dropId(event)
              if (source) void tabs[action](source)
            }}
          >
            <Icon name={action === 'openTab' ? 'note.new' : 'mode.split'} size="sm" />
            {t(action === 'openTab' ? 'noteMenu.openTab' : 'noteMenu.openBeside')}
          </div>
        ))}
      </div>
    )
  if (!tabs.notes.length) return null
  return (
    <div className="note-tabs">
      <div className="note-tabs-scroll" ref={bar} role="group" aria-label={t('noteMenu.tabs')}>
        {tabs.notes.map(({ id, title }, index) => {
          const name = displayTitle(title, headlines.get(id))
          return (
            <div
              key={id}
              className="note-tab"
              data-active={id === selected || undefined}
              data-reference={id === tabs.reference?.id || undefined}
              draggable
              onDragStart={(event) => {
                event.dataTransfer.effectAllowed = 'move'
                event.dataTransfer.setData(DRAG_TAB, id)
              }}
              onDragOver={dragOver}
              onDrop={(event) => {
                const source = dropId(event)
                if (!source) return
                if (event.dataTransfer.types.includes(DRAG_TAB)) tabs.move(source, id)
                else void tabs.openTab(source)
              }}
            >
              <button
                type="button"
                className="note-tab-name"
                aria-current={id === selected}
                data-temporary={id === tabs.temporary || undefined}
                title={id === tabs.temporary ? format(t('noteMenu.keepTab'), { name }) : name}
                onDoubleClick={() => {
                  if (tabs.temporary === id) void tabs.openTab(id)
                }}
                onClick={() => tabs.activate(id)}
                onKeyDown={(event) => {
                  if (event.ctrlKey || event.metaKey || event.shiftKey) return
                  const key = event.key
                  if (key === 'Delete' || key === 'Backspace') {
                    event.preventDefault()
                    void tabs.close(id)
                    return
                  }
                  const count = tabs.notes.length
                  const target =
                    key === 'ArrowLeft'
                      ? (index + count - 1) % count
                      : key === 'ArrowRight'
                        ? (index + 1) % count
                        : key === 'Home'
                          ? 0
                          : key === 'End'
                            ? count - 1
                            : -1
                  const other = tabs.notes[target]
                  if (!other) return
                  event.preventDefault()
                  if (event.altKey) tabs.move(id, other.id)
                  else {
                    const buttons =
                      bar.current?.querySelectorAll<HTMLButtonElement>('.note-tab-name')
                    buttons?.[target]?.focus()
                    tabs.activate(other.id)
                  }
                }}
              >
                {name}
              </button>
              <button
                type="button"
                className="note-tab-action"
                aria-label={format(t('noteMenu.closeTab'), { name })}
                onClick={() => void tabs.close(id)}
              >
                <Icon name="tag.remove" size="xs" />
              </button>
            </div>
          )
        })}
      </div>
      {tabs.pending ? <span className="note-tab-hint">{t('noteMenu.chooseAnother')}</span> : null}
      <button
        type="button"
        className="note-tab-action"
        aria-label={t(
          tabs.reference || tabs.pending ? 'noteMenu.closeReference' : 'noteMenu.reference',
        )}
        title={t(
          tabs.reference || tabs.pending ? 'noteMenu.closeReference' : 'noteMenu.dropBeside',
        )}
        aria-pressed={!!tabs.reference || tabs.pending}
        onDragOver={dragOver}
        onDrop={(event) => {
          const source = dropId(event)
          if (source) tabs.openBeside(source)
        }}
        onClick={() => {
          if (tabs.reference || tabs.pending) tabs.closeReference()
          else if (selected) tabs.openBeside(selected)
        }}
      >
        <Icon name="mode.split" size="sm" />
      </button>
    </div>
  )
}
