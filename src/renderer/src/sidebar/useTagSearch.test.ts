// @vitest-environment happy-dom
import { act, useState } from 'react'
import { afterEach, expect, it } from 'vitest'
import { renderHook, unmountAll } from '../../../../tests/support/render-hook'
import { MAX_SEARCH_TERMS } from '../../../core/search'
import type { NoteFilter } from '../../../core/tags'
import { useTagSearch } from './useTagSearch'

afterEach(unmountAll)

const alpha = { id: '0192a6f0-0000-7000-8000-00000000f001', name: 'Alpha' }
const beta = { id: '0192a6f0-0000-7000-8000-00000000f002', name: 'Beta plan' }
const tags = [alpha, beta]
const single: NoteFilter = { kind: 'tag', tagId: alpha.id }

function mount(initialQuery = '', initialFilter: NoteFilter | null = null, initialView = true) {
  return renderHook(
    (records: typeof tags) => {
      const [query, changeQuery] = useState(initialQuery)
      const [filter, setFilter] = useState(initialFilter)
      const [inView, setInView] = useState(initialView)
      const search = useTagSearch({
        filter,
        inView,
        query,
        tags: records,
        changeQuery,
        showFilter(next) {
          changeQuery('')
          setFilter(next)
          setInView(true)
        },
      })
      return { ...search, query, changeQuery, filter, inView }
    },
    { props: tags, strict: true },
  )
}

it('retains single-tag navigation until a second selection turns both into removable search pills', () => {
  const hook = mount()
  const toggle = hook.current.toggle
  act(() => toggle(alpha.id))
  expect(hook.current.filter).toEqual(single)
  expect(hook.current.query).toBe('')
  act(() => toggle(beta.id))
  expect(hook.current.filter).toBeNull()
  expect(hook.current.query).toBe('tag:Alpha tag:"Beta plan" ')
  expect(hook.current.ids).toEqual([alpha.id, beta.id])
  act(() => toggle(alpha.id))
  expect(hook.current.query).toBe('tag:"Beta plan" ')
  act(() => toggle(beta.id))
  expect(hook.current.query).toBe('')
  expect(hook.current.ids).toEqual([])
})

it('preserves the visible search when moving or removing the current filter', () => {
  const hook = mount('work OR play', single)
  act(() => hook.current.toggle(beta.id))
  expect(hook.current.query).toBe('tag:Alpha tag:"Beta plan" (work OR play)')
  act(() => hook.current.toggle(beta.id))
  expect(hook.current.filter).toEqual(single)
  expect(hook.current.query).toBe('work OR play')
  act(() => hook.current.toggle(alpha.id))
  expect(hook.current.query).toBe('work OR play')
  const second = mount('title:weekly', single)
  act(() => second.current.toggle(alpha.id))
  expect(second.current.filter).toBeNull()
  expect(second.current.query).toBe('title:weekly')
})

it('preserves existing non-tag scope while refining a search, and avoids rendering the sidebar on each key', () => {
  const hook = mount('tag:Alpha w', { kind: 'pinned' })
  const { ids, toggle } = hook.current
  act(() => hook.current.changeQuery('tag:Alpha work'))
  expect(hook.current.ids).toBe(ids)
  expect(hook.current.toggle).toBe(toggle)
  act(() => toggle(beta.id))
  expect(hook.current.filter).toEqual({ kind: 'pinned' })
  expect(hook.current.query).toBe('tag:Alpha tag:"Beta plan" work')
})

it('follows selected IDs across rename and deletion without editing a later manual search', () => {
  const hook = mount('', single)
  act(() => hook.current.toggle(beta.id))
  const renamed = { ...alpha, name: 'Alpha team' }
  hook.rerender([renamed, beta])
  expect(hook.current.query).toBe('tag:"Alpha team" tag:"Beta plan" ')
  hook.rerender([beta])
  expect(hook.current.query).toBe('tagId:' + alpha.id + ' tag:"Beta plan" ')
  act(() => hook.current.changeQuery('tag:"Beta plan" title:tomorrow'))
  hook.rerender([{ ...beta, name: 'Beta' }])
  expect(hook.current.query).toBe('tag:"Beta plan" title:tomorrow')
})

it('leaves the current filter and text intact on overflow and clears the notice after editing', () => {
  const query = 'word '.repeat(MAX_SEARCH_TERMS - 1)
  const hook = mount(query, single)
  act(() => hook.current.toggle(beta.id))
  expect(hook.current.filter).toEqual(single)
  expect(hook.current.query).toBe(query)
  expect(hook.current.blocked).toBe(beta.id)
  act(() => hook.current.changeQuery('work'))
  expect(hook.current.blocked).toBeUndefined()
  act(() => hook.current.toggle(beta.id))
  expect(hook.current.query).toBe('tag:Alpha tag:"Beta plan" work')
})

it('never promotes a hidden tag into an all-notes search, including before the first results arrive', () => {
  const hook = mount('title:proposal', single, false)
  act(() => hook.current.toggle(beta.id))
  expect(hook.current.query).toBe('tag:"Beta plan" title:proposal')
  expect(hook.current.filter).toEqual(single)
  expect(hook.current.inView).toBe(false)
})

it('adds tags within a visible pinned view even when the previous global search has been cleared', () => {
  const hook = mount('', { kind: 'pinned' }, false)
  act(() => hook.current.toggle(beta.id))
  expect(hook.current.query).toBe('tag:"Beta plan" ')
  expect(hook.current.filter).toEqual({ kind: 'pinned' })
  expect(hook.current.inView).toBe(true)
})

it('restores the exact saved query and its layout key after removing a sidebar refinement', () => {
  const query = 'title:weekly tag:"alpha"'
  const hook = mount(query)
  act(() => hook.current.toggle(beta.id))
  expect(hook.current.ids).toContain(beta.id)
  act(() => hook.current.toggle(beta.id))
  expect(hook.current.query).toBe(query)
})

it('restores the uncapped single view after removing its added tag', () => {
  const hook = mount('', single)
  act(() => hook.current.toggle(beta.id))
  act(() => hook.current.toggle(beta.id))
  expect(hook.current.filter).toEqual(single)
  expect(hook.current.query).toBe('')
})

it('does not promote a previously inactive term when the draft includes duplicate tags', () => {
  const query = 'word '.repeat(MAX_SEARCH_TERMS - 3) + 'tag:Alpha #Alpha tag:Alpha ignored'
  const hook = mount(query)
  act(() => hook.current.toggle(beta.id))
  expect(hook.current.query).toBe(query)
  expect(hook.current.blocked).toBe(beta.id)
})

it('keeps a partial tag name editable when a different tag is added', () => {
  const hook = mount('tag:"Alpha')
  act(() => hook.current.toggle(beta.id))
  expect(hook.current.query).toBe('tag:"Beta plan" tag:"Alpha')
})
