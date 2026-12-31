import { crc32, deflateSync } from 'node:zlib'
// A small deterministic RGBA test card. No source asset or private metadata.
const be = (n) => {
  const out = Buffer.alloc(4)
  out.writeUInt32BE(n)
  return out
}
const chunk = (name, body) => {
  const bytes = Buffer.concat([Buffer.from(name), body])
  return Buffer.concat([be(body.length), bytes, be(crc32(bytes))])
}
const width = 224,
  height = 96
const raw = Buffer.alloc(height * (1 + 4 * width))
for (let y = 0; y < height; y++)
  for (let x = 0; x < width; x++) {
    const i = Math.floor((x - 14) / 28)
    const bar =
      i >= 0 && i < 7 && (x - 14) % 28 < 22 && y < 82 && y >= 82 - [23, 47, 36, 60, 48, 69, 55][i]
    raw.set(
      bar ? (i === 5 ? [14, 126, 105, 255] : [47, 95, 175, 255]) : [233, 241, 250, 255],
      y * (1 + 4 * width) + 1 + 4 * x,
    )
  }
export const png = Buffer.concat([
  Buffer.from('89504e470d0a1a0a', 'hex'),
  chunk('IHDR', Buffer.concat([be(width), be(height), Buffer.from([8, 6, 0, 0, 0])])),
  chunk('IDAT', deflateSync(raw)),
  chunk('IEND', Buffer.alloc(0)),
])
