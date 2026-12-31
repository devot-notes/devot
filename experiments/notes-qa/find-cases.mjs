// Expectations use explicit text, independent of either editor's matcher.
export const raw = [
  '# Trial \u4e2d\u6587 \ud83d\ude80',
  'cat Cat cat \ud83d\udc69\u200d\ud83d\udcbb cafe\u0301 caf\u00e9',
  'A:17 / a:29 / A:45',
  '| Value | Link |',
  '| --- | --- |',
  '| a\\|b | [[Another note]] |',
  '[Example](devot://note/01940000-0000-7000-8000-000000000001)',
  '',
].join('\r\n')
const base = raw.replaceAll('\r\n', '\n')
export const cases = [
  {
    query: 'cat',
    replacement: 'bird',
    single: base.replace('cat Cat cat', 'bird Cat cat'),
    all: base.replace('cat Cat cat', 'bird bird bird'),
  },
  {
    query: 'cat',
    replacement: '$1',
    sensitive: true,
    all: base.replace('cat Cat cat', () => '$1 Cat $1'),
  },
  {
    query: '(A):([0-9]+)',
    replacement: '$2-$1',
    regexp: true,
    sensitive: true,
    all: base.replace('A:17 / a:29 / A:45', '17-A / a:29 / 45-A'),
  },
  { query: 'caf\u00e9', replacement: '\u8336', all: base.replace('caf\u00e9', '\u8336') },
  {
    query: '(?=cat)',
    replacement: '!',
    regexp: true,
    all: base.replace('cat Cat cat', '!cat !Cat !cat'),
  },
  {
    query: '(?<word>\u4e2d\u6587) (.)',
    regexp: true,
    replacement: '$2/$<word>',
    all: base.replace('\u4e2d\u6587 \ud83d\ude80', '\ud83d\ude80/\u4e2d\u6587'),
  },
  {
    query: '(?<=c)a|(?<=ca)t',
    regexp: true,
    replacement: '!',
    all: base
      .replace('cat Cat cat', 'c!! C!! c!!')
      .replace('cafe', 'c!fe')
      .replace('caf\u00e9', 'c!f\u00e9'),
  },
]
