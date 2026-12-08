// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_EDITOR_SETTINGS } from '../../core/editorSettings'
import { SYNC_OFF, type SyncSnapshot } from './sync'

const mockState = vi.hoisted(() => ({
  settings: null as Record<string, unknown> | null,
  sync: null as SyncSnapshot | null,
  editorPatches: [] as Record<string, unknown>[],
  syncPatches: [] as Record<string, unknown>[],
}))

vi.mock('./editorSettings', () => ({
  editorSettings: () => mockState.settings ?? { ...DEFAULT_EDITOR_SETTINGS },
  changeEditorSettings: vi.fn<
    (patch: Record<string, unknown>) => Promise<{
      revision: number
      settings: Record<string, unknown>
    }>
  >(async (patch) => {
    mockState.editorPatches.push(patch)
    const next = { ...(mockState.settings ?? DEFAULT_EDITOR_SETTINGS), ...patch }
    mockState.settings = next
    return { revision: mockState.editorPatches.length, settings: next }
  }),
}))

vi.mock('./sync', async (orig) => {
  const actual = await orig<typeof import('./sync')>()
  return {
    ...actual,
    syncSnapshot: () => ({ ...actual.SYNC_OFF }),
    refreshSyncSnapshot: vi.fn<() => Promise<SyncSnapshot>>(
      async () => mockState.sync ?? { ...actual.SYNC_OFF },
    ),
    changeSync: vi.fn<
      (patch: {
        relayUrl?: string
        enabled?: boolean
        icloudAutoJoin?: boolean
      }) => Promise<SyncSnapshot>
    >(async (patch) => {
      mockState.syncPatches.push(patch)
      mockState.sync = {
        ...(mockState.sync ?? actual.SYNC_OFF),
        ...(patch.icloudAutoJoin !== undefined ? { icloudAutoJoin: patch.icloudAutoJoin } : {}),
      }
      return mockState.sync
    }),
  }
})

import { setPrivacyMode } from './privacyMode'

describe('setPrivacyMode', () => {
  afterEach(() => {
    mockState.settings = null
    mockState.sync = null
    mockState.editorPatches = []
    mockState.syncPatches = []
  })

  it('saves previous values, turns risky switches off, and restores them when turned off', async () => {
    mockState.settings = {
      ...DEFAULT_EDITOR_SETTINGS,
      loadRemoteImages: true,
      loadRemoteEmbeds: true,
      autoDownloadUpdates: true,
      privacyMode: false,
      privacyPrevious: null,
    }
    mockState.sync = { ...SYNC_OFF, icloudAutoJoin: true }

    await setPrivacyMode(true)

    expect(mockState.syncPatches).toEqual([{ icloudAutoJoin: false }])
    expect(mockState.editorPatches).toEqual([
      {
        privacyMode: true,
        privacyPrevious: {
          loadRemoteImages: true,
          loadRemoteEmbeds: true,
          autoDownloadUpdates: true,
          icloudAutoJoin: true,
        },
        loadRemoteImages: false,
        loadRemoteEmbeds: false,
        autoDownloadUpdates: false,
      },
    ])
    expect(mockState.sync?.icloudAutoJoin).toBe(false)
    expect(mockState.settings?.['privacyMode']).toBe(true)

    await setPrivacyMode(false)

    expect(mockState.syncPatches).toEqual([{ icloudAutoJoin: false }, { icloudAutoJoin: true }])
    expect(mockState.editorPatches[1]).toEqual({
      privacyMode: false,
      privacyPrevious: null,
      loadRemoteImages: true,
      loadRemoteEmbeds: true,
      autoDownloadUpdates: true,
    })
    expect(mockState.sync?.icloudAutoJoin).toBe(true)
    expect(mockState.settings?.['privacyMode']).toBe(false)
  })

  it('skips sync_set when icloudAutoJoin was already off', async () => {
    mockState.settings = {
      ...DEFAULT_EDITOR_SETTINGS,
      loadRemoteImages: false,
      loadRemoteEmbeds: false,
      autoDownloadUpdates: true,
      privacyMode: false,
      privacyPrevious: null,
    }
    mockState.sync = { ...SYNC_OFF, icloudAutoJoin: false }

    await setPrivacyMode(true)
    expect(mockState.syncPatches).toEqual([])
    expect(mockState.settings?.['autoDownloadUpdates']).toBe(false)

    await setPrivacyMode(false)
    expect(mockState.syncPatches).toEqual([])
    expect(mockState.settings?.['autoDownloadUpdates']).toBe(true)
  })
})
