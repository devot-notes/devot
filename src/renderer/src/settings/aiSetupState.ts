import { writeClipboardText } from '../clipboard'
import { manualConfig, type ManualAgent } from './manualAgents'
import type { McpClient, McpScope } from './mcpConfigs'
import { aiAccessSummary, connectMcpClient, loadMcpAccess, mcpSetup, saveMcpAccess } from './window'

export async function readGuide() {
  const [setup, access, books] = await Promise.all([mcpSetup(), loadMcpAccess(), aiAccessSummary()])
  return { setup, access, books }
}

export type Guide = Awaited<ReturnType<typeof readGuide>>

export function firstConnection({ setup, access, books }: Guide) {
  return (
    !access.enabled &&
    books.allowed === 0 &&
    setup.clients.every((c) => c.state === 'notConnected' || c.state === 'notInstalled')
  )
}

export function guideScope(view: Guide, writing: boolean): McpScope {
  if (!firstConnection(view)) return view.access.scope
  return writing ? 'readWrite' : 'read'
}

export function canConfigure(view: Guide, id: McpClient) {
  const c = view.setup.clients.find((row) => row.client === id)
  return !!(
    c &&
    c.state === 'notConnected' &&
    c.preview &&
    c.revision &&
    view.setup.command &&
    !view.setup.temporary
  )
}

/** The native connect turns the bridge on. Set a first-time read-only scope while it is
 * still off, never open a read/write interval, and never rewrite an existing entry. */
export async function configure(view: Guide, id: McpClient, writing: boolean) {
  const latest = await readGuide()
  const client = latest.setup.clients.find((c) => c.client === id)
  const { access, books } = latest
  const stale = () => new Error('E_AI_SETUP_CHANGED')
  if (!client || JSON.stringify(view) !== JSON.stringify(latest) || !books.notebooks) throw stale()
  const scope = guideScope(latest, writing)
  const backgroundStart = access.backgroundStart
  if (client.state === 'connected') {
    if (!access.enabled) await saveMcpAccess({ enabled: true, scope, backgroundStart })
  } else {
    if (!canConfigure(latest, id)) throw stale()
    if (scope !== access.scope) {
      const saved = await saveMcpAccess({ enabled: false, scope, backgroundStart })
      if (saved.enabled || saved.scope !== scope || saved.backgroundStart !== backgroundStart)
        throw stale()
    }
    const result = await connectMcpClient(id, client.revision)
    if (result.client !== id || result.state !== 'connected') throw stale()
  }
  const next = await readGuide()
  if (
    !next.access.enabled ||
    next.access.scope !== scope ||
    !next.setup.clients.some((c) => c.client === id && c.state === 'connected')
  )
    throw stale()
  return next
}

// Imported clients own their files. Only enable Devot and supply the exact preview.
export async function prepareImport(view: Guide, id: ManualAgent, writing: boolean) {
  const latest = await readGuide()
  const text = manualConfig(id, latest.setup)
  if (!text || !latest.books.notebooks || JSON.stringify(latest) !== JSON.stringify(view))
    throw new Error('E_AI_SETUP_CHANGED')
  await writeClipboardText(text)
  const { access } = latest
  if (access.enabled) return latest
  const scope = guideScope(latest, writing)
  const saved = await saveMcpAccess({
    enabled: true,
    scope,
    backgroundStart: access.backgroundStart,
  })
  if (!saved.enabled || saved.scope !== scope) throw new Error('E_AI_SETUP_CHANGED')
  return { ...latest, access: saved }
}
