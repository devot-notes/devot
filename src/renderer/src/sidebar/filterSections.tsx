import { memo, type ReactElement, type ReactNode } from 'react'
import { MAX_SEARCH_TERMS } from '../../../core/search'
import { MAX_SAVED_SEARCH_QUERY_CHARS } from '../../../core/savedSearches'
import type { TagColorValue } from '../../../core/storage'
import { MAX_TAG_NAME_CHARS, type NoteFilter } from '../../../core/tags'
import { trimWhitespace } from '../../../core/text'
import { commandMatches, heldCommandKey } from '../commands/registry'
import type { MenuPoint } from '../contextMenu'
import { countOf } from '../format'
import { format as fill, t } from '../i18n'
import { isImeKey } from '../ime'
import { Icon } from '../icons/Icon'
import type { IconName } from '../icons/symbols'
import { tagShortcut } from '../tagMenu'
import { WriterLabel } from '../WriterLabel'
import { AgentIcon } from './AgentIcon'
import { agentFilter, below, filterRowOf, format, sameFilter } from './model'
import { NameField, TagGlyph } from './NameField'
import { sectionHeader } from './sectionHeader'
import { keepFocusOnMenu } from './useMenus'
import type { SidebarView } from './view'
import './tagSearch.css'

const FilterContents = memo(function FilterContents({
  icon,
  label,
  tagName,
  tagColor,
  pinned,
  unseen,
  count,
  locale,
}: {
  icon: IconName | ReactElement
  label: ReactNode
  tagName: string | undefined
  tagColor: TagColorValue | null
  pinned: boolean
  unseen: boolean
  count: number
  locale: string
}) {
  const total = format(count, locale)
  return (
    <>
      {tagName !== undefined ? (
        <TagGlyph color={tagColor} name={tagName} />
      ) : typeof icon === 'string' ? (
        <Icon name={icon} size="md" />
      ) : (
        icon
      )}
      <span
        className="source-label"
        dir="auto"
        title={tagName === undefined && typeof label === 'string' ? label : undefined}
      >
        {label}
      </span>
      {pinned ? (
        <span className="tag-pin" aria-hidden="true">
          <Icon name="notes.pinned" size="xs" />
        </span>
      ) : null}
      {unseen && count === 0 ? null : (
        <span
          className="source-count"
          title={total.length >= 3 ? total : undefined}
          aria-hidden={unseen || undefined}
        >
          {total}
        </span>
      )}
      {unseen && count > 0 ? (
        <span className="visually-hidden">
          {countOf(count, locale, 'authorship.unseenOne', 'authorship.unseenOther')}
        </span>
      ) : null}
    </>
  )
})

export const filterRow = (
  v: SidebarView,
  filter: NoteFilter,
  icon: IconName | ReactElement,
  label: ReactNode,
  count: number,
  extra?: string,
  tag?: {
    name: string
    color: TagColorValue | null
    pinned?: boolean
    onMenu: (at: MenuPoint) => void
  },
  /** An agent's row counts its unseen changes, and none when there are none. */
  unseen?: boolean,
) => {
  const { props } = v
  const { noteTarget } = v.drops
  const { rowProps } = v.keys
  const { rowMenuTarget, openFilterRowMenu } = v.menus
  const key = filterRowOf(filter).key
  const { onTagNotes, onSetNotesStatus, onToggleSearchTag } = props
  const primary = sameFilter(props.filter, filter)
  const searched = filter.kind === 'tag' && props.searchTagIds?.includes(filter.tagId)
  const combine = tag && onToggleSearchTag
  const drop = noteTarget(
    key,
    filter.kind === 'status' && onSetNotesStatus
      ? (ids) => onSetNotesStatus(ids, filter.status)
      : filter.kind === 'tag' && onTagNotes
        ? (ids) => onTagNotes(ids, filter.tagId)
        : undefined,
    false,
  )
  return (
    <button
      type="button"
      {...rowProps(key)}
      {...drop.handlers}
      className={`source filter${extra ? ` ${extra}` : ''}${drop.className}${rowMenuTarget === key ? ' menu-target' : ''}`}
      data-pinned={tag?.pinned ? 'true' : undefined}
      aria-pressed={primary || !!searched}
      title={combine ? tag.name + '\n' + t('sidebar.matchTags') : tag?.name}
      aria-keyshortcuts={combine ? 'Shift+Space Shift+ArrowUp Shift+ArrowDown' : undefined}
      aria-description={tag?.pinned ? t('sidebar.pinned') : undefined}
      aria-describedby={combine ? 'tag-keys' : undefined}
      onClick={(event) => {
        if (
          filter.kind === 'tag' &&
          onToggleSearchTag &&
          event.metaKey &&
          !event.altKey &&
          !event.shiftKey &&
          !event.ctrlKey
        )
          return onToggleSearchTag(filter.tagId)
        props.onFilter(primary ? null : filter)
      }}
      onMouseDown={keepFocusOnMenu}
      onContextMenu={(e) => {
        e.preventDefault()
        if (tag) tag.onMenu({ x: e.clientX, y: e.clientY })
        else if (filter.kind === 'pinned' || filter.kind === 'status') {
          void openFilterRowMenu(key, filter)
        }
      }}
    >
      <FilterContents
        icon={icon}
        label={label}
        tagName={tag?.name}
        tagColor={tag?.color ?? null}
        pinned={tag?.pinned === true}
        unseen={unseen === true}
        count={count}
        locale={v.locale}
      />
    </button>
  )
}

export function tagsSection(v: SidebarView) {
  const { props, orderedTags, pinnedTags } = v
  const ws = props.workspace
  const { folded, revealed } = v.folds
  const { editingTag, setEditingTag, tagMenu, openTagMenu, runTagAction, tagTarget } = v.menus
  return orderedTags.length > 0 ? (
    <>
      {sectionHeader(
        v,
        'tags',
        'tags-heading',
        t('sidebar.tags'),
        'tags-list',
        <button
          type="button"
          className="tool tool-small"
          aria-label={t('sidebar.searchTags')}
          title={t('sidebar.searchTags')}
          onClick={props.onSearchTags}
        >
          <Icon name="search" size="sm" />
        </button>,
      )}
      {!folded.has('tags') && props.onToggleSearchTag ? (
        <span className="visually-hidden" id="tag-keys">
          {t('sidebar.tagKeys')}
        </span>
      ) : null}
      {folded.has('tags') ? null : (
        <ul
          id="tags-list"
          className="sources tags"
          aria-labelledby="tags-heading"
          ref={revealed('section:tags')}
        >
          {orderedTags.map((tag) => (
            <li
              key={tag.id}
              data-motion-key={`tag:${tag.id}`}
              onDoubleClick={(e) => e.metaKey || props.readOnly || setEditingTag(tag.id)}
              onKeyDown={(e) => {
                if (e.target !== e.currentTarget.firstElementChild || isImeKey(e.nativeEvent))
                  return
                if (heldCommandKey(e)) return e.preventDefault()
                if (commandMatches('sidebar.rowMenu', e)) {
                  e.preventDefault()
                  return openTagMenu(tag, below(e.target as Element))
                }
                const action = tagShortcut(e)
                if (
                  !action &&
                  props.onToggleSearchTag &&
                  e.shiftKey &&
                  !e.metaKey &&
                  !e.ctrlKey &&
                  !e.altKey
                ) {
                  if (e.key === ' ') {
                    e.preventDefault()
                    if (!e.repeat) props.onToggleSearchTag(tag.id)
                    return
                  }
                  if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
                    e.preventDefault()
                    const row = e.currentTarget
                    const next =
                      e.key === 'ArrowDown' ? row.nextElementSibling : row.previousElementSibling
                    next?.querySelector<HTMLElement>('[data-sidebar-row]')?.focus()
                    return
                  }
                }
                // A workspace deletes no tag (Backspace there does nothing).
                if (!action || (action === 'delete' && ws)) return
                e.preventDefault()
                runTagAction(action, tagTarget(tag))
              }}
            >
              {editingTag === tag.id ? (
                <div className="source tag-row">
                  <TagGlyph color={tag.color} name={tag.name} />
                  <NameField
                    name={tag.name}
                    max={MAX_TAG_NAME_CHARS}
                    label="tag.nameLabel"
                    onDone={(name, byKey) => {
                      setEditingTag(undefined)
                      const clean = name === null ? '' : trimWhitespace(name)
                      if (clean && clean !== tag.name) {
                        props.onRenameTag(tag.id, clean)
                      }
                      if (byKey) {
                        const key = filterRowOf({ kind: 'tag', tagId: tag.id }).key
                        queueMicrotask(() => v.elements.rowElements.current.get(key)?.focus())
                      }
                    }}
                  />
                </div>
              ) : (
                filterRow(
                  v,
                  { kind: 'tag', tagId: tag.id },
                  'tag',
                  tag.name,
                  props.tagCounts.get(tag.id) ?? 0,
                  `tag-row${tagMenu?.id === tag.id ? ' menu-target' : ''}`,
                  {
                    name: tag.name,
                    color: tag.color,
                    pinned: pinnedTags.has(tag.id),
                    onMenu: (at) => openTagMenu(tag, at),
                  },
                )
              )}
              {props.blockedSearchTag === tag.id ? (
                <p className="tag-search-note" role="status">
                  {fill(t('sidebar.tagLimit'), {
                    terms: format(MAX_SEARCH_TERMS, v.locale),
                    chars: format(MAX_SAVED_SEARCH_QUERY_CHARS, v.locale),
                  })}
                </p>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      {!folded.has('tags') &&
      props.onToggleSearchTag &&
      (props.filter?.kind === 'tag' || !!props.searchTagIds?.length) ? (
        <p className="tag-search-note">{t('sidebar.matchTags')}</p>
      ) : null}
    </>
  ) : null
}

export function agentsSection(v: SidebarView) {
  const { props } = v
  const { folded, revealed } = v.folds
  return props.agents && props.agents.length > 0 ? (
    <>
      {sectionHeader(
        v,
        'agents',
        'agents-heading',
        t('sidebar.agents'),
        'agents-list',
        props.onAgentHistory ? (
          <button
            type="button"
            className="tool tool-small section-tool-persistent"
            title={t('agentReview.showHistory')}
            aria-label={t('agentReview.showHistory')}
            aria-haspopup="dialog"
            onClick={props.onAgentHistory}
          >
            <Icon name="history" size="sm" />
          </button>
        ) : null,
      )}
      {folded.has('agents') ? null : (
        <ul
          id="agents-list"
          className="sources"
          aria-labelledby="agents-heading"
          ref={revealed('section:agents')}
        >
          {props.agents.map((agent) => (
            <li key={agent.key}>
              {filterRow(
                v,
                agentFilter(agent),
                <AgentIcon writer={agent} />,
                <WriterLabel writer={agent} />,
                agent.unseen,
                'agent-row',
                undefined,
                true,
              )}
            </li>
          ))}
        </ul>
      )}
    </>
  ) : null
}
