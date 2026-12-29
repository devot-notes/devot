import { LanguageDescription } from '@codemirror/language'
import { languages } from '@codemirror/language-data'

/** Use the same grammar for highlighting and indentation, including file extensions like py and rs. */
export function languageForCode(word: string) {
  if (!word || /^(?:text|plaintext|txt)$/i.test(word)) return null
  return (
    LanguageDescription.matchLanguageName(languages, word, true) ??
    LanguageDescription.matchFilename(languages, 'file.' + word.toLowerCase())
  )
}
