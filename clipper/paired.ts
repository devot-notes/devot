import { fromBase64 } from '../src/core/base64'
import { toHex } from '../src/core/hex'
import { sha256Hex } from '../src/core/sha256'

const encoder = new TextEncoder()
const unverified = 'E_CLIP_UNVERIFIED'

export class ApprovalRequired extends Error {}

export async function pairedRequest(
  port: number,
  key: string,
  origin: string | undefined,
  method: string,
  path: string,
  body: unknown,
): Promise<unknown> {
  const signal = AbortSignal.timeout(20000)
  const hint = sha256Hex(`devot-clip-hint:${sha256Hex(key)}`).slice(0, 16)
  async function post(endpoint: string, nonce: string, data?: ArrayBuffer) {
    const response = await fetch(`http://127.0.0.1:${port}/v1/clip/${endpoint}`, {
      method: 'POST',
      credentials: 'omit',
      redirect: 'error',
      cache: 'no-store',
      signal,
      headers: {
        'X-Clip-Nonce': nonce,
        ...(origin ? { Origin: origin } : {}),
        ...(endpoint === 'prove' ? { 'X-Devot-Clip-Hint': hint } : {}),
      },
      ...(data ? { body: data } : {}),
    }).catch(() => {
      throw new Error('E_CLIP_CONNECTION')
    })
    if (endpoint === 'prove' && (response.status === 401 || response.status === 403))
      throw new ApprovalRequired(unverified)
    if (response.status === 429) throw new Error('E_HTTP_RATE_LIMITED')
    if (!response.ok) throw new Error(unverified)
    return response.json()
  }
  const challenge = toHex(crypto.getRandomValues(new Uint8Array(32)))
  let result: { value?: unknown; error?: string }
  try {
    const { id, proof } = await post('prove', challenge)
    if (
      typeof id !== 'string' ||
      !/^[0-9a-f]{64}$/.test(id) ||
      typeof proof !== 'string' ||
      proof.length !== 44
    )
      throw new Error(unverified)
    const mac = await crypto.subtle.importKey(
      'raw',
      encoder.encode(sha256Hex(key)),
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['sign', 'verify'],
    )
    const context = (label: string) => encoder.encode(`devot-clip-v1:${label}:${challenge}:${id}`)
    if (!(await crypto.subtle.verify('HMAC', mac, fromBase64(proof), context('server'))))
      throw new Error(unverified)

    // The port can change hands between fetches. Each direction has a fresh single-use key.
    async function cipher(label: string) {
      const bytes = await crypto.subtle.sign('HMAC', mac, context(label))
      return crypto.subtle.importKey('raw', bytes, 'AES-GCM', false, ['encrypt', 'decrypt'])
    }
    const params = { name: 'AES-GCM', iv: new Uint8Array(12) }
    const request = await crypto.subtle.encrypt(
      params,
      await cipher('request'),
      encoder.encode(JSON.stringify({ key, method, path, body })),
    )
    const { sealed } = await post('send', id, request)
    const response = await crypto.subtle.decrypt(
      params,
      await cipher('response'),
      fromBase64(sealed),
    )
    result = JSON.parse(new TextDecoder().decode(response))
    if (!result || (!('value' in result) && typeof result.error !== 'string'))
      throw new Error(unverified)
  } catch (error) {
    if (
      error instanceof ApprovalRequired ||
      (error instanceof Error &&
        (error.message === 'E_CLIP_CONNECTION' || error.message === 'E_HTTP_RATE_LIMITED'))
    )
      throw error
    throw new Error(unverified, { cause: error })
  }
  if (result.error) throw new Error(result.error)
  return result.value
}
