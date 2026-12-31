import { mkdtempSync, readFileSync, writeFileSync, copyFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createHash } from 'node:crypto'
import { build } from 'esbuild'
import { pathToFileURL } from 'node:url'
import { fixture } from './fixture.mjs'
import { png } from './chart.mjs'
const find = process.argv[2] === 'find'
const parity = process.argv[2] === 'table'
const bytes = Number(process.argv[2])
if (!find && !parity && ![20480, 102400, 204800, 256000, 1048576, 5242880].includes(bytes))
  throw new Error('Choose a fixture byte count')
const dir = mkdtempSync(join(tmpdir(), 'devot-notes-qa-'))
const write = (file, value) => writeFileSync(join(dir, file), value)
write('Weekly.png', png)
let original
if (parity) {
  const source = join(dir, 'reference.mjs')
  await build({
    entryPoints: [join(import.meta.dirname, 'reference.mjs')],
    outfile: source,
    bundle: true,
    format: 'esm',
    platform: 'node',
  })
  const model = await import(pathToFileURL(source).href)
  original = model.control
  write('import-crlf.md', model.raw)
  const expected = model.trace()
  write('expected.json', JSON.stringify(expected))
  write('control.ts', 'export const expected=' + JSON.stringify(expected))
  copyFileSync(join(import.meta.dirname, 'Table.test.tsx.in'), join(dir, 'Table.test.tsx'))
  copyFileSync(join(import.meta.dirname, 'RichProbe.tsx.in'), join(dir, 'RichProbe.tsx'))
} else if (find) {
  const { cases, raw } = await import('./find-cases.mjs')
  original = raw.replaceAll('\r\n', '\n')
  write('import-crlf.md', raw)
  write('cases.json', JSON.stringify(cases))
  write(
    'find-cases.ts',
    'export const cases: {query:string,replacement:string,single?:string,all:string,sensitive?:boolean,regexp?:boolean}[]=' +
      JSON.stringify(cases),
  )
  copyFileSync(join(import.meta.dirname, 'Find.test.tsx.in'), join(dir, 'Find.test.tsx'))
} else original = fixture(bytes)
const sha = createHash('sha256').update(original).digest('hex')
const key = 'org.devot.notes.nshqa.batchqa.v15.' + sha
write('original.md', original)
write(
  'nsh.json',
  JSON.stringify({ name: 'Devot Notes QA v15', id: 'org.devot.notes.nshqa.batchqa' }),
)
write(
  'tsconfig.json',
  JSON.stringify({ extends: './.nsh/tsconfig.json', include: ['*.tsx', '*.ts'] }),
)
write(
  'fixture.ts',
  'export const sample=' +
    JSON.stringify(find ? 'Find and links' : parity ? 'Table sample' : bytes / 1024 + ' KiB') +
    ';export const key=' +
    JSON.stringify(key) +
    ';export const size=' +
    Buffer.byteLength(original) +
    ';export const original=' +
    JSON.stringify(original),
)
for (const name of [
  'App.tsx',
  'FormatPalette.tsx',
  'App.test.tsx',
  'Reading.tsx',
  'Outline.tsx',
  'Library.tsx',
  'shelf.ts',
  'chrome.ts',
])
  copyFileSync(join(import.meta.dirname, name + '.in'), join(dir, name))
// The fixture never changes. Compute its production seed once outside the UI turn.
const seed = join(dir, 'seed.mjs')
await build({
  entryPoints: [join(import.meta.dirname, '../../src/core/notes/body.ts')],
  outfile: seed,
  bundle: true,
  platform: 'node',
  format: 'esm',
})
const { seedClient, seedState } = await import(pathToFileURL(seed).href)
const client = seedClient('01940000-0000-7000-8000-000000000001', original)
write('seed.bin', seedState('01940000-0000-7000-8000-000000000001', original))
// Each fixture remains byte-identical to the frozen baseline. Defer construction
// of the two long strings until explicitly selected. No second notes database.
const { raw } = await import('./find-cases.mjs')
let table = original
if (!parity) {
  const entry = join(dir, 'reference.mjs')
  await build({
    entryPoints: [join(import.meta.dirname, 'reference.mjs')],
    outfile: entry,
    bundle: true,
    format: 'esm',
    platform: 'node',
  })
  const model = await import(pathToFileURL(entry).href)
  table = model.control
  if (find) {
    for (const name of [
      'Concentration',
      'Indent',
      'Write',
      'Material',
      'Attachment',
      'Format',
      'Library',
      'Outline',
      'Lifecycle',
      'Scheme',
      'Appearance',
      'Navigation',
    ])
      copyFileSync(join(import.meta.dirname, name + '.test.tsx.in'), join(dir, name + '.test.tsx'))
    copyFileSync(join(import.meta.dirname, 'Focus.test.tsx.in'), join(dir, 'Focus.test.tsx'))
    copyFileSync(join(import.meta.dirname, 'Reading.test.tsx.in'), join(dir, 'Reading.test.tsx'))
    write('table.md', table)
    const expected = model.trace()
    write('table-expected.json', JSON.stringify(expected))
    write('control.ts', 'export const expected=' + JSON.stringify(expected))
  }
}
const catalog = [
  ['Find and links', raw.replaceAll('\r\n', '\n')],
  ['Table sample', table],
  ['200 KiB', fixture(204800)],
  ['5 MiB', fixture(5242880)],
]
const quote = JSON.stringify
const generated = catalog.map(([title, text]) => {
  const storage =
    'org.devot.notes.nshqa.batchqa.v15.' + createHash('sha256').update(text).digest('hex')
  const seedId = seedClient('01940000-0000-7000-8000-000000000001', text)
  let value = quote(text)
  if (text.length > 10000) {
    const blockStart = text.indexOf('## Section 0')
    const repeat = text.indexOf('## Section 0', blockStart + 1)
    if (blockStart < 0 || repeat < 0) throw Error('Unknown benchmark')
    const pattern = text.slice(blockStart, repeat)
    let end = blockStart,
      count = 0
    while (text.startsWith(pattern, end)) {
      count++
      end += pattern.length
    }
    value =
      quote(text.slice(0, blockStart)) +
      '+' +
      quote(pattern) +
      '.repeat(' +
      count +
      ')+' +
      quote(text.slice(end))
  }
  return (
    '{title:' +
    quote(title) +
    ',key:' +
    quote(storage) +
    ',client:' +
    seedId +
    ',read:()=>' +
    value +
    '}'
  )
})
write('catalog.ts', 'export const examples=[' + generated.join(',') + ']')
const bundle = await build({
  metafile: true,
  inject: [join(import.meta.dirname, 'graphemes.mjs')],
  define: { __WEEKLY_BYTES__: JSON.stringify([...png]), __SYNTHETIC_CLIENT__: String(client) },
  entryPoints: [join(import.meta.dirname, 'document.mjs')],
  outfile: join(dir, 'document.js'),
  bundle: true,
  format: 'esm',
  platform: 'browser',
  target: 'es2022',
  minify: true,
})
write(
  'document.d.ts',
  `import type {EditorDecoration,EditorChange,EditorEdit,EditorSelection,EditorPosition,EditorCompletionItem} from 'nsh/base'
export const hintLimit:number
export type HintProjection={labels:EditorDecoration[],tail:{from:number,line:number,count:number}|null}|null
export function projectHints(text:string,last?:HintProjection,first?:number,before?:string):HintProjection
export type FormatOption={id:string,label:string,key:string,hint:string}
export const formats:FormatOption[]
export const chartBytes:Uint8Array
export function acceptsChart(data:Uint8Array):boolean
export function chartOnPage(text:string):boolean
export const importSeed:string
export const MAX_BOOK_NAME_CHARS:number
export function seedClient(id:string,text:string):number
export function charCount(text:string):number
export function lineFeeds(text:string):string
export function trimWhitespace(text:string):string
export function wellFormed(text:string):string
export function cleanTagName(text:string):string
export function clipTitle(text:string):string
export function foldText(text:string):string
export function preview(text:string):string
export interface LibraryItem {pinned?:boolean;n:number;id:string;title:string;book:string;excerpt:string;changed:boolean}
export type Snapshot=import('nsh').ReadonlyListSource<LibraryItem>
export function createLibrary():{configure:(count:number)=>Snapshot;filter:(query:string,big:boolean)=>Snapshot;saved:(n:number,text:string)=>Snapshot;current:()=>Snapshot}
export function libraryNote(n:number):{number:number;title:string;key:string;read:()=>string;client:number}
export function libraryNumber(key:string):number|null
export function tableAction(text:string,selections:EditorSelection[],id:string):{
  edits:EditorEdit[]
  selection:EditorSelection
  expected:string
}|null
export interface Heading {key:string; line:number; level:number;label:string;parent:number;hasChildren:boolean}
export function outlineHeadings(text:string):Heading[]
export function currentHeading(rows:Heading[],line:number):number
export function shownHeadings(rows:Heading[],folded:ReadonlySet<string>):number[]
export function shownAncestor(rows:Heading[],shown:number[],index:number):number
export function headingMatcher(rows:Heading[]):(query:string)=>number[]
export function matchingHeadings(rows:Heading[],query:string):number[]
export function headingPath(rows:Heading[],index:number):string
export function touchesPage(start:number,firstEdit:number):boolean
export function readingPage(source:string,start:number):{text:string,next:number|null,blocked:boolean}
export function documentFor(key:string,original:string,saved?:string|null,seedId?:number):{
  prepareFormat(selections:EditorSelection[]):null|(()=>boolean)
  format(selections:EditorSelection[],id:string):{incomplete:true}|{overflow:true}|{edits:EditorEdit[],expected:string,selection:EditorSelection}|null
  attach(selection:EditorSelection):{edits:EditorEdit[],expected:string,selection:EditorSelection}|null
  offset(pos:EditorPosition):number
  actions():{
   search(text:string,selection:EditorSelection,options:{query:string,regexp:boolean,caseSensitive:boolean},template:string,action:string):{message:string,selection?:EditorSelection,edits?:EditorEdit[],expected?:string}
   openLink(text:string,pos:EditorPosition):{title:string,body:string}|null
   completions(text:string,pos:EditorPosition):EditorCompletionItem[]
  }
  currentText():string
  value():string
  change(change:EditorChange):number
  checkpoint():string
}`,
)
// Include only the dependencies present in the runnable JS, with notices.
// Do not copy the build host's paths into the handoff.
const packages = new Map()
for (const out of Object.values(bundle.metafile.outputs)) {
  if (out.imports.length) throw Error('Unexpected external module')
  for (const file of Object.keys(out.inputs)) {
    if (!file.includes('node_modules/')) continue
    const path = resolve(file)
    const at = path.lastIndexOf('/node_modules/') + '/node_modules/'.length
    const parts = path.slice(at).split('/')
    const root = path.slice(0, at) + parts.slice(0, parts[0].startsWith('@') ? 2 : 1).join('/')
    const { name, version, license } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
    if (license !== 'MIT' && license !== 'ISC') throw Error('Review dependency ' + name)
    packages.set(name + '@' + version, readFileSync(join(root, 'LICENSE'), 'utf8'))
  }
}
write(
  'THIRD_PARTY.txt',
  [...packages.keys()]
    .sort()
    .map((id) => id + '\n' + packages.get(id))
    .join('\n'),
)
console.log(dir)
