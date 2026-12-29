import { useEffect, useState, type ComponentProps } from 'react'
import { errorCode } from '../../../core/errors'

type EditorModule = typeof import('./MainNoteEditor')
let editor: EditorModule | undefined
let pending: Promise<EditorModule> | undefined

function load() {
  return (pending ??= import('./MainNoteEditor').then(
    (module) => {
      editor = module
      return module
    },
    (error: unknown) => {
      pending = undefined
      throw error
    },
  ))
}

/** Only the first note waits for code, in parallel with its title and body. */
export function prepareNoteEditor() {
  return editor ? undefined : load()
}

export function DeferredNoteEditor(props: ComponentProps<EditorModule['MainNoteEditor']>) {
  // A selection hands off a preopened body in this commit. Suspending here
  // after the import resolves would release it before the editor can take it.
  const [loaded, setLoaded] = useState(() => editor)
  const { noteId, onOpenFailed } = props
  useEffect(() => {
    if (loaded) return
    // Direct selections (for example a restored note) can bypass select().
    let current = true
    void load().then(
      (module) => {
        if (current) setLoaded(module)
      },
      (error: unknown) => {
        if (current) onOpenFailed?.(noteId, errorCode(error))
      },
    )
    return () => {
      current = false
    }
  }, [loaded, noteId, onOpenFailed])
  return loaded ? <loaded.MainNoteEditor {...props} /> : null
}
