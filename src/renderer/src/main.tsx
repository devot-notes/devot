import { lazy, StrictMode, Suspense } from 'react'
import { createRoot } from 'react-dom/client'
import { invoke } from './ipc'
import { App } from './App'
import { isPhoneLayout, phoneDevice } from './phone/navigation'
import { setIPhoneWording, setPhoneDevice } from './i18n'
import { Localised, startLocale } from './liveLocale'
import { watchCompositions } from './ime'
import { prepareCoreWorker, startCore } from './core-client'
import { forwardConsole, forwardUncaught, type LogEntry } from './log'
import { editorSettings, startEditorSettings, subscribeEditorSettings } from './editorSettings'
import { startShortcutSettings } from './commands/shortcutSettings'
import { startSidebarSurround } from './sidebarSurround'
import { followSystemAccent } from './theme/accent'
import { startAppearance } from './theme/appearance'
import { startPluginThemes } from './theme/pluginThemes'
import { startBackdropPainter } from './theme/backdropWindow'
import { startMotion } from './motionPreference'
import { applyMotionScale } from './motionTiming'
import { watchDialogExits } from './dialogMotion'
import './theme/tokens.css'
import './app.css'
import './preview/content.css'

const sendLog = (entry: LogEntry) => invoke('log_write', { ...entry })
forwardConsole(console, sendLog)
forwardUncaught(window, sendLog)

if (!isPhoneLayout(navigator.userAgent)) prepareCoreWorker()
await startLocale()
setIPhoneWording(isPhoneLayout(navigator.userAgent))
setPhoneDevice(phoneDevice(navigator.userAgent, navigator.maxTouchPoints))
// Before any key handler: the key that ends a composition is the input method's.
watchCompositions(window)
startEditorSettings()
startShortcutSettings()
startAppearance()
startPluginThemes()
startBackdropPainter()
startMotion()
applyMotionScale(document.documentElement)
watchDialogExits()
startSidebarSurround()
if (!DEVOT_UI_TEST) {
  void followSystemAccent(document.documentElement.style, () => editorSettings().systemAccent)
    .then((refresh) => subscribeEditorSettings(refresh))
    .catch(() => console.warn('W_SYSTEM_ACCENT_FAILED'))
}

// Tests call these from the page: a bundle, unlike the dev server, has no URL for each module.
if (DEVOT_UI_TEST) {
  Object.assign(globalThis, { devotTestModules: { invoke, startCore } })
}

const PhoneApp = lazy(() => import('./phone/PhoneApp').then((m) => ({ default: m.PhoneApp })))

const root = document.getElementById('root')
if (!root) throw new Error('E_RENDERER_ROOT_MISSING')

createRoot(root).render(
  <StrictMode>
    <Localised
      render={() =>
        isPhoneLayout(navigator.userAgent) ? (
          <Suspense>
            <PhoneApp />
          </Suspense>
        ) : (
          <App />
        )
      }
    />
  </StrictMode>,
)
