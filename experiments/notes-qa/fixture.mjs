import { longNote } from '../../tests/ui/longNote.ts'

const header = '# Trial \u4e2d\u6587 \u{1f680}\n\n'
const block = longNote(4096)
function parts(bytes) {
  const remaining = bytes - Buffer.byteLength(header)
  const count = Math.floor(remaining / Buffer.byteLength(block))
  const tail = remaining % Buffer.byteLength(block)
  return [count, ('x'.repeat(71) + '\n').repeat(Math.ceil(tail / 72)).slice(0, tail)]
}
export function fixture(bytes) {
  const [count, tail] = parts(bytes)
  return header + block.repeat(count) + tail
}
