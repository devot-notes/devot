import type { ComponentProps } from 'react'
import { Icon } from './icons/Icon'

/** A pop-up as a capsule: the value, then a round button with the up and down chevron. */
export function Select(props: ComponentProps<'select'>) {
  return (
    <span className="select">
      <select {...props} />
      <span className="select-chevron" aria-hidden="true">
        <Icon name="popup" size="sm" />
      </span>
    </span>
  )
}
