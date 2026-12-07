// Privacy Mode preset: turns off and locks the risky external-fetch and auto-join switches
// together, remembering their prior values so turning it off restores them.
import type { EditorSettings, PrivacyPrevious } from '../../core/editorSettings'
import { changeEditorSettings, editorSettings } from './editorSettings'
import { changeSync, syncSnapshot } from './sync'

export async function setPrivacyMode(on: boolean): Promise<void> {
  const current: EditorSettings = editorSettings()
  const sync = syncSnapshot()
  if (on) {
    const previous: PrivacyPrevious = current.privacyPrevious ?? {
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
  const restoreAutoJoin = prev?.icloudAutoJoin ?? false
  if (restoreAutoJoin !== sync.icloudAutoJoin) {
    await changeSync({ icloudAutoJoin: restoreAutoJoin })
  }
  await changeEditorSettings({
    privacyMode: false,
    privacyPrevious: null,
    loadRemoteImages: prev?.loadRemoteImages ?? false,
    loadRemoteEmbeds: prev?.loadRemoteEmbeds ?? false,
    autoDownloadUpdates: prev?.autoDownloadUpdates ?? true,
  })
}
