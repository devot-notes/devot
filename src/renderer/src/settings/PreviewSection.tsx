import { useEditorSettings } from '../editorSettings'
import { t } from '../i18n'
import { SettingToggle, SettingsSection, useSettingsChange } from './controls'
import { failureText } from '../failure'

export function PreviewSection() {
  const settings = useEditorSettings()
  const [error, change] = useSettingsChange()

  return (
    <section className="settings-section" aria-labelledby="preview-title">
      <h2 id="preview-title" className="visually-hidden">
        {t('previewSettings.title')}
      </h2>
      {error ? (
        <p role="alert" className="settings-error">
          {failureText('previewSettings.failed', error)}
        </p>
      ) : null}
      <SettingsSection title="previewSettings.title">
        <SettingToggle
          label="previewSettings.syncScroll"
          description="previewSettings.syncScrollHint"
          checked={settings.syncScroll}
          onChange={(syncScroll) => change({ syncScroll })}
        />

        <SettingToggle
          label="previewSettings.remoteImages"
          description={
            settings.privacyMode
              ? 'generalSettings.privacyModeLockedHint'
              : 'previewSettings.remoteImagesHint'
          }
          checked={settings.loadRemoteImages}
          disabled={settings.privacyMode}
          onChange={(loadRemoteImages) => change({ loadRemoteImages })}
        />

        <SettingToggle
          label="previewSettings.remoteEmbeds"
          description={
            settings.privacyMode
              ? 'generalSettings.privacyModeLockedHint'
              : 'previewSettings.remoteEmbedsHint'
          }
          checked={settings.loadRemoteEmbeds}
          disabled={settings.privacyMode}
          onChange={(loadRemoteEmbeds) => change({ loadRemoteEmbeds })}
        />
      </SettingsSection>
    </section>
  )
}
