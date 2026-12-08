import { DEFAULT_EDITOR_SETTINGS, type PrivacyPrevious } from '../../core/editorSettings'
import { changeEditorSettings, editorSettings } from './editorSettings'
import { changeSync, refreshSyncSnapshot, syncSnapshot } from './sync'

/**
 * Turns Privacy Mode on or off as a preset over the individual switches.
 * Turning on saves the current values (including live sync state) and turns all risky switches off.
 * Turning off restores the saved values and clears the snapshot.
 */
export async function setPrivacyMode(on: boolean): Promise<void> {
  const current = editorSettings()
  if (on) {
    const sync = await refreshSyncSnapshot().catch(() => syncSnapshot())
    const previous: PrivacyPrevious = {
      loadRemoteImages: current.loadRemoteImages,
      loadRemoteEmbeds: current.loadRemoteEmbeds,
      autoDownloadUpdates: current.autoDownloadUpdates,
      icloudAutoJoin: sync.icloudAutoJoin,
    }
    if (sync.icloudAutoJoin) {
      await changeSync({ icloudAutoJoin: false })
    }
    await changeEditorSettings({
      privacyMode: true,
      privacyPrevious: previous,
      loadRemoteImages: false,
      loadRemoteEmbeds: false,
      autoDownloadUpdates: false,
    })
    return
  }

  const prev = current.privacyPrevious
  const restoreImages = prev?.loadRemoteImages ?? DEFAULT_EDITOR_SETTINGS.loadRemoteImages
  const restoreEmbeds = prev?.loadRemoteEmbeds ?? DEFAULT_EDITOR_SETTINGS.loadRemoteEmbeds
  const restoreUpdates = prev?.autoDownloadUpdates ?? DEFAULT_EDITOR_SETTINGS.autoDownloadUpdates
  const restoreIcloud = prev?.icloudAutoJoin ?? false

  const sync = await refreshSyncSnapshot().catch(() => syncSnapshot())
  if (sync.icloudAutoJoin !== restoreIcloud) {
    await changeSync({ icloudAutoJoin: restoreIcloud })
  }
  await changeEditorSettings({
    privacyMode: false,
    privacyPrevious: null,
    loadRemoteImages: restoreImages,
    loadRemoteEmbeds: restoreEmbeds,
    autoDownloadUpdates: restoreUpdates,
  })
}
