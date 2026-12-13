import { createCipheriv, createDecipheriv, createHmac, randomBytes } from 'node:crypto'

// Independent simulated Devot, using only the digest passed to the confirmation link.
export function peer(digest: () => string, answer: (path: string, body: unknown) => unknown) {
  const fallback = globalThis.fetch
  let context = ''
  const derive = (label: string) =>
    createHmac('sha256', digest())
      .update('devot-clip-v1:' + label + ':' + context)
      .digest()
  return async (url: RequestInfo | URL, init?: RequestInit) => {
    if (!String(url).includes('/v1/clip/')) return fallback(url, init)
    const headers = new Headers(init?.headers)
    const nonce = headers.get('X-Clip-Nonce')
    if (String(url).endsWith('/prove')) {
      const id = randomBytes(32).toString('hex')
      context = nonce + ':' + id
      return Response.json({ id, proof: derive('server').toString('base64') })
    }
    if (!context.endsWith(':' + nonce)) throw new Error('unexpected challenge')
    const input = Buffer.from(init!.body as ArrayBuffer)
    const open = createDecipheriv('aes-256-gcm', derive('request'), Buffer.alloc(12))
    open.setAuthTag(input.subarray(-16))
    const call = JSON.parse(
      Buffer.concat([open.update(input.subarray(0, -16)), open.final()]).toString(),
    )
    const seal = createCipheriv('aes-256-gcm', derive('response'), Buffer.alloc(12))
    const result = await answer(call.path, call.body)
    return Response.json({
      sealed: Buffer.concat([
        seal.update(JSON.stringify({ value: result })),
        seal.final(),
        seal.getAuthTag(),
      ]).toString('base64'),
    })
  }
}
