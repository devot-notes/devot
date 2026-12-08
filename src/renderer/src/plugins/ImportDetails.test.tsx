import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { ImportDetails } from './ImportDetails'

const noop = () => {}

describe('ImportDetails', () => {
  it('marks Done as the default button', () => {
    const html = renderToStaticMarkup(
      <ImportDetails
        problems={[{ path: 'Note.md', code: 'E_IMPORT_UNSUPPORTED', noteTitle: 'Note' }]}
        onClose={noop}
        onNote={noop}
      />,
    )
    expect(html).toContain('class="button button-default"')
    expect(html).not.toContain('button primary')
  })
})
