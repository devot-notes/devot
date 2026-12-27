import { describe, expect, it } from 'vitest'
import { propertyReplacement } from './propertyWrite'

describe('note properties as a front matter prefix', () => {
  it('adds one complete map, keeping comments, nested keys and block strings', () => {
    const draft = '# Hi\nauthor: Jo\noptions:\n  width: small\ntext: |\n  ---\n  Hi\n'
    expect(propertyReplacement('', draft)).toBe('---\n' + draft + '\n---\n')
  })

  it('preserves the opener, terminator, EOL style and absent final line break', () => {
    expect(propertyReplacement('--- \r\nage: 2\r\n... \r\n', 'age: 3\nageUnit: days')).toBe(
      '--- \r\nage: 3\r\nageUnit: days\r\n... \r\n',
    )
    expect(propertyReplacement('---\n---', '{age: 3}')).toBe('---\n{age: 3}\n---')
    expect(propertyReplacement('---\n---\n', '# draft')).toBe('---\n# draft\n---\n')
  })

  it('removes the full prefix only for an explicitly cleared existing block', () => {
    expect(propertyReplacement('---\nkey: value\n---\n', '  ')).toBe('')
    expect(propertyReplacement('', '')).toBeNull()
  })

  it.each([
    '---\nkey: value',
    'key: value\n...\nnoise',
    'age: 2\nage: 3',
    'title: [',
    'plain text',
    '- first',
    'key: a\n---\nkey: b',
  ])('rejects anything other than a single valid map or comment (%s)', (draft) => {
    expect(propertyReplacement('', draft)).toBeNull()
  })
})
