import type { MessageKey } from '../i18n'
import { shellWord, type McpSetup } from './mcpConfigs'

export const manualAgents = [
  { id: 'qwenwork', title: 'integrations.qwenwork', hint: 'integrations.qwenImport' },
  { id: 'githubcopilot', title: 'integrations.githubcopilot', hint: 'integrations.copilotImport' },
  { id: 'opencode', title: 'integrations.opencode', hint: 'integrations.opencodeImport' },
] as const satisfies readonly { id: string; title: MessageKey; hint: MessageKey }[]

export type ManualAgent = (typeof manualAgents)[number]['id']

export function manualConfig(id: ManualAgent, setup: McpSetup) {
  if (!setup.command || setup.temporary) return null
  const { command, args } = setup
  if (id === 'opencode')
    return 'opencode mcp add devot --global -- ' + [command, ...args].map(shellWord).join(' ')
  const key = id === 'githubcopilot' ? 'servers' : 'mcpServers'
  return JSON.stringify({ [key]: { devot: { type: 'stdio', command, args } } }, null, 2)
}
