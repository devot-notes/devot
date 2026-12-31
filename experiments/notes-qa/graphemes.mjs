// Only injected into this QA build at references to Intl.Segmenter.
// NSH QuickJS 0.12 has no Intl.Segmenter. Use CodeMirror's own grapheme
// boundaries. Do not change the global object or claim full ICU equivalence.
import { findClusterBreak } from '@codemirror/state'
class EditorGraphemes {
  constructor(_locale, options) {
    if (options?.granularity !== 'grapheme') throw Error('Unsupported segmentation')
  }
  *segment(text) {
    for (let index = 0; index < text.length;) {
      const end = findClusterBreak(text, index)
      yield { segment: text.slice(index, end) }
      index = end
    }
  }
}
export { EditorGraphemes as 'Intl.Segmenter' }
