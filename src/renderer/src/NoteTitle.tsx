import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react'
import { isImeKey } from './ime'

function fitHeight(el: HTMLTextAreaElement): void {
  el.style.height = 'auto'
  const height = el.scrollHeight
  if (height > 0) el.style.height = `${height}px`
}

/** Whether the caret is on the last visual line of a wrapped title, so Down Arrow moves into the body. */
function caretOnLastLine(el: HTMLTextAreaElement): boolean {
  const style = getComputedStyle(el)
  const lineHeight = parseFloat(style.lineHeight)
  if (!Number.isFinite(lineHeight) || lineHeight <= 0 || el.scrollHeight <= lineHeight * 1.5)
    return true
  const pos = el.selectionEnd
  if (pos >= el.value.length) return true
  const mirror = document.createElement('div')
  mirror.style.position = 'fixed'
  mirror.style.visibility = 'hidden'
  mirror.style.pointerEvents = 'none'
  mirror.style.top = '0'
  mirror.style.left = '-99999px'
  mirror.style.boxSizing = style.boxSizing
  mirror.style.width = `${el.getBoundingClientRect().width}px`
  mirror.style.padding = style.padding
  mirror.style.border = style.border
  mirror.style.font = style.font
  mirror.style.letterSpacing = style.letterSpacing
  mirror.style.whiteSpace = 'pre-wrap'
  mirror.style.overflowWrap = style.overflowWrap
  mirror.style.wordBreak = style.wordBreak
  const before = document.createTextNode(el.value.slice(0, pos))
  const caret = document.createElement('span')
  caret.textContent = '\u200b'
  const after = document.createTextNode(el.value.slice(pos))
  const end = document.createElement('span')
  end.textContent = '\u200b'
  mirror.append(before, caret, after, end)
  document.body.append(mirror)
  try {
    return end.getBoundingClientRect().top - caret.getBoundingClientRect().top < lineHeight * 0.5
  } finally {
    mirror.remove()
  }
}

export function NoteTitle({
  inputRef,
  ariaLabel,
  placeholder,
  value,
  readOnly,
  onChange,
  onEnter,
  onArrowDown,
}: {
  inputRef?: RefObject<HTMLTextAreaElement | null>
  ariaLabel: string
  placeholder: string
  value: string
  readOnly: boolean
  onChange: (value: string) => void
  onEnter: () => void
  onArrowDown: () => void
}) {
  const localRef = useRef<HTMLTextAreaElement | null>(null)
  const fieldRef = inputRef ?? localRef

  useLayoutEffect(() => {
    const el = fieldRef.current
    if (el && value.length >= 0) fitHeight(el)
  }, [fieldRef, value])

  useEffect(() => {
    const el = fieldRef.current
    if (!el) return
    let lastWidth = el.getBoundingClientRect().width
    let observer: ResizeObserver | undefined
    if (typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver((entries) => {
        const width = entries[0]?.contentRect.width ?? el.getBoundingClientRect().width
        if (Math.abs(width - lastWidth) < 0.5) return
        lastWidth = width
        fitHeight(el)
      })
      observer.observe(el)
    }
    const fonts = document.fonts
    const onFonts = () => fitHeight(el)
    fonts?.addEventListener?.('loadingdone', onFonts)
    return () => {
      observer?.disconnect()
      fonts?.removeEventListener?.('loadingdone', onFonts)
    }
  }, [fieldRef])

  return (
    <textarea
      ref={fieldRef}
      className="title"
      rows={1}
      aria-label={ariaLabel}
      placeholder={placeholder}
      value={value}
      readOnly={readOnly}
      onChange={(e) => onChange(e.target.value)}
      onKeyDown={(e) => {
        // Return finishes the title and moves on; Shift+Return stays out of a single-paragraph title.
        // Down Arrow moves through wrapped title lines and enters the body from the last line.
        if (e.metaKey || e.ctrlKey || e.altKey) return
        if (isImeKey(e.nativeEvent)) return
        if (e.key === 'Enter') {
          e.preventDefault()
          if (!e.shiftKey) onEnter()
          return
        }
        if (e.shiftKey || e.key !== 'ArrowDown') return
        if (!caretOnLastLine(e.currentTarget)) return
        e.preventDefault()
        onArrowDown()
      }}
    />
  )
}
