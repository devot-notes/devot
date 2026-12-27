import { LanguageDescription } from '@codemirror/language'
import { languages } from '@codemirror/language-data'

/** Loaded only when the idle sample contains a fenced language. */
export function warmLanguages(names: readonly string[]): void {
  for (const name of names) {
    void LanguageDescription.matchLanguageName(languages, name)
      ?.load()
      .catch(() => {})
  }
}
