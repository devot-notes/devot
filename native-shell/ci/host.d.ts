// Portable checking of the small host surface consumed here. nsh check uses
// the CLI's complete declarations instead and does not load this directory.
declare namespace JSX {
  interface Element {
    readonly __view: unique symbol
  }
  interface ElementChildrenAttribute {
    children: unknown
  }
}
type Child = JSX.Element | string | false | null
interface Box {
  children?: Child | Child[]
  style?: Partial<
    Record<
      | 'flex'
      | 'padding'
      | 'paddingHorizontal'
      | 'paddingVertical'
      | 'gap'
      | 'fontSize'
      | 'borderRadius',
      number
    > &
      Record<'backgroundColor' | 'fontWeight' | 'color' | 'flexDirection' | 'flexWrap', string>
  >
}
declare function Each<T>(props: {
  of: readonly T[]
  key?: (item: T) => string
  children: (item: () => T) => JSX.Element
}): JSX.Element
declare module 'nsh' {
  export function signal<T>(value: T): { (): T; set(value: T): void }
  export function mount(root: () => JSX.Element): void
  export function View(props: Box & { role?: 'button'; onPress?: () => void }): JSX.Element
  export function Text(props: Box): JSX.Element
  export const Storage: {
    getItem(key: string): Promise<string | null>
    setItem(key: string, value: string): Promise<void>
  }
}
declare module 'nsh/desktop' {
  export function Window(props: { id: string; children: () => JSX.Element }): JSX.Element
}
declare module 'nsh/base' {
  export function Editor(props: {
    testID: string
    language: string
    softWrap: boolean
    readOnly: boolean
    value: string
    onChange: (event: { value: string }) => void
    class: string
  }): JSX.Element
}
declare module 'nsh/test' {
  export function test(name: string, run: () => Promise<void>): void
  export function expect(value: unknown): {
    toBe(expected: unknown): void
    toContain(expected: unknown): void
  }
  export function open(
    entry: string,
    options?: {
      platform?: 'macos'
      width?: number
      height?: number
      storage?: Record<string, string>
    },
  ): Promise<{
    waitFor(text: string): Promise<void>
    press(selector: string): Promise<void>
    type(selector: string, text: string): Promise<void>
    keyboard: { press(key: string): Promise<void> }
    storage(): Record<string, string>
    texts(): string[]
  }>
}
