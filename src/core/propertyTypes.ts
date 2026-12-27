// Typed note properties: the front matter keys other than the ones Devot keeps as note fields. Apart
// from properties.ts, which reads YAML, so the window types and checks them without the parser.
import { charCount } from './text'

export type PropertyValue = string | number | boolean | readonly string[] | null

export type PropertyType = 'text' | 'number' | 'checkbox' | 'date' | 'list'

export type Properties = Readonly<Record<string, PropertyValue>>

/** Front matter keys a note keeps as its own fields (title, tags, status) or that templates read (notebook): never table columns. */
const FIELD_KEYS = new Set(['title', 'tags', 'status', 'notebook'])

export const MAX_PROPERTY_KEY_CHARS = 64
export const MAX_PROPERTY_TEXT_CHARS = 2_000
export const MAX_PROPERTY_ITEMS = 100

const DATE = /^\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])$/

export const isFieldKey = (key: string) => FIELD_KEYS.has(key.toLowerCase())

export function validPropertyKey(key: string): boolean {
  return (
    key.trim() === key &&
    key !== '' &&
    charCount(key) <= MAX_PROPERTY_KEY_CHARS &&
    !/[\p{Cc}\p{Zl}\p{Zp}]/u.test(key) &&
    !isFieldKey(key)
  )
}

/** Add one cell to a column's inferred type without retaining earlier values. */
export function extendPropertyType(
  type: PropertyType | undefined,
  value: PropertyValue,
): PropertyType | undefined {
  if (value === null || type === 'list') return type
  if (Array.isArray(value)) return 'list'
  if (type === 'text') return type
  const own: PropertyType =
    typeof value === 'boolean'
      ? 'checkbox'
      : typeof value === 'number'
        ? 'number'
        : typeof value === 'string' && DATE.test(value)
          ? 'date'
          : 'text'
  return type === undefined || type === own ? own : 'text'
}

/** The type a column of values reads as: checkboxes, numbers or dates when every value given is one, a list when any is, text otherwise. */
export function propertyType(values: Iterable<PropertyValue>): PropertyType {
  let type: PropertyType | undefined
  for (const value of values) {
    type = extendPropertyType(type, value)
    if (type === 'list') return type
  }
  return type ?? 'text'
}
