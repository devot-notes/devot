import { useRef, type KeyboardEvent, type MouseEvent } from 'react'
import { useContextMenu, type MenuGroups } from '../contextMenu'
import { displayTitles, type HeadlineLoader } from '../headlines'
import { useStable } from '../stable'
import { t } from '../i18n'
import type { useOpenNote } from './useOpenNote'

type Open = ReturnType<typeof useOpenNote>
type Target = { menu: ReturnType<Open['history']>; labels: string[] }
const groups: MenuGroups<string, Target> = [
  Array.from({ length: 12 }, (_, i) => ({
    action: String(i),
    label: 'note.untitled' as const,
    shown: ({ labels }: Target) => i < labels.length,
    text: ({ labels }: Target) => labels[i] ?? t('note.untitled'),
  })),
]

export function useHistoryMenu(open: Open, load: HeadlineLoader | undefined) {
  const show = useContextMenu(
    'noteHistory',
    groups,
    (action, { menu }) => void open.jump(menu, Number(action)),
  )
  const generation = useRef(0)
  const current = useStable(open.history)
  return (by: 1 | -1) => {
    const popup = async (button: HTMLButtonElement) => {
      const token = ++generation.current
      const menu = open.history(by)
      if (!menu.items.length) return
      const titles = await displayTitles(load, menu.items)
      if (
        token !== generation.current ||
        !button.isConnected ||
        button.disabled ||
        current(by).now !== menu.now
      )
        return
      const names = menu.items.map(({ id }) => {
        const title = titles.get(id)!.replace(/\s+/gu, ' ').trim() || t('note.untitled')
        const chars = Array.from(title.slice(0, 130))
        return chars.length > 60 ? chars.slice(0, 60).join('') + '…' : title
      })
      const labels = names.map((name, i) =>
        names.indexOf(name) === names.lastIndexOf(name)
          ? name
          : name + ' · ' + menu.items[i]!.id.slice(-6),
      )
      const { left, bottom } = button.getBoundingClientRect()
      await show({ menu, labels }, { x: left, y: bottom })
    }
    return {
      'aria-haspopup': 'menu' as const,
      'aria-description': t('command.historyHint'),
      onContextMenu: (e: MouseEvent<HTMLButtonElement>) => {
        e.preventDefault()
        void popup(e.currentTarget)
      },
      onKeyDown: (e: KeyboardEvent<HTMLButtonElement>) => {
        if (e.key !== 'ArrowDown' || e.metaKey || e.ctrlKey || e.shiftKey) return
        e.preventDefault()
        if (!e.repeat) void popup(e.currentTarget)
      },
    }
  }
}
