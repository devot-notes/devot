import type { HttpApiCall } from '../../core/httpApi'
import { UUID_V7 } from '../../core/ids'

export interface McpActivity {
  noteId: string
  action: 'read' | 'updated' | 'created'
  client: string
}

type Listener = (activity: McpActivity) => void
const listeners = new Set<Listener>()

/** Only this window's current subscribers see the event. Nothing is saved or replayed. */
export function subscribeMcpActivity(listener: Listener): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** Rust attaches a client only to authenticated bridge calls. A proposal is not an edit. */
export function reportMcpActivity(call: HttpApiCall, result: unknown): void {
  if (!call.client || !listeners.size) return
  let action: McpActivity['action']
  switch (call.op) {
    case 'notes.read':
      action = 'read'
      break
    case 'notes.create':
      action = 'created'
      break
    case 'notes.append':
    case 'notes.update':
      action = 'updated'
      break
    default:
      return
  }
  if (!result || typeof result !== 'object' || !('id' in result)) return
  const noteId = result.id
  if (typeof noteId !== 'string' || !UUID_V7.test(noteId)) return
  if (action !== 'created' && noteId !== call.note) return
  // The display name is supplied by the client. Never echo paths, URLs, or commands.
  const { name } = call.client
  const client = /^[\p{L}\p{N}][\p{L}\p{N} _-]{0,31}$/u.test(name) ? name : 'MCP'
  for (const listener of listeners) {
    try {
      listener({ noteId, action, client })
    } catch {
      // A broken indicator must not interrupt the queue or expose the request in a log.
      console.warn('W_MCP_ACTIVITY_LISTENER_FAILED')
    }
  }
}
