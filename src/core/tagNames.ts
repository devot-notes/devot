export const MAX_TAG_NAME_CHARS = 100

// A search can compare each typed filter with thousands of names. Reuse the
// default locale's accent-sensitive collation, without retaining any names.
let names: Intl.Collator | undefined
export function sameName(a: string, b: string): boolean {
  names ??= new Intl.Collator(undefined, { sensitivity: 'accent' })
  return names.compare(a, b) === 0
}
