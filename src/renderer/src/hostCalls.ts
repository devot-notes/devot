import { useEffect, useState, useRef } from 'react'
import type { BatchProposal } from '../../core/aiBatch'
import type { HttpApiCall } from '../../core/httpApi'
import type { DailyNotesSettings } from '../../core'
import { CLI_APPEND_EVENT, cliAppendHost, resolveAppendTarget } from './cliAppend'
import type { Core } from './core-client'
import { errorCode } from '../../core/errors'
import { dbChanged } from './externalChanges'
import { HTTP_API_DONE_TEST, HTTP_API_EVENT, httpApiHost } from './httpApiHost'
import { hostRequest } from './hostRequests'
import { invoke } from './ipc'
import { editingAllowed } from './licence'
import { QUICK_CAPTURE_EVENT, answerCapture, readCaptureRequest } from './quickCaptureHost'
import { track } from './usage'
import { listenHere } from './windowEvents'

/** Quick capture (menu bar mode): this window's core makes the note the capture window sent, and the list shows it. */
export function useQuickCapture(core: Core | undefined, refresh: (c: Core) => Promise<unknown>) {
  useEffect(() => {
    if (!core || DEVOT_UI_TEST) return
    return listenHere<unknown>(QUICK_CAPTURE_EVENT, (e) => {
      const request = readCaptureRequest(e.payload)
      if (!request) return
      void answerCapture(
        request,
        (id) => invoke('quick_capture_claim', { id }),
        (r) =>
          hostRequest(core, async () => {
            if (r.status !== undefined || r.tags !== undefined) {
              await core.capture(r.title, r.body, r.bookId, {
                ...(r.status !== undefined ? { status: r.status } : {}),
                ...(r.tags !== undefined ? { tags: r.tags } : {}),
              })
            } else {
              await core.capture(r.title, r.body, r.bookId)
            }
          }),
        (id, error) => invoke('quick_capture_done', { id, error }),
      ).then((saved) => {
        if (!saved) return
        track('note.created', { from: 'quick_capture' })
        void refresh(core)
      })
    }).stop
  }, [core, refresh])
}

export function useHttpApi(
  core: Core | undefined,
  applyToOpenNote: (id: string, update: Uint8Array) => void,
) {
  const [review, setReview] = useState<{ core: Core; preview: BatchProposal['preview'] }>()
  const reviewing = useRef<Core | undefined>(undefined)
  const close = () => {
    if (!review) return
    reviewing.current = undefined
    setReview(undefined)
    void review.core.cancelAgentBatch(review.preview.id).catch(() => {})
  }
  useEffect(() => {
    if (!core) return
    let current = true
    const run = (call: HttpApiCall) =>
      hostRequest(core, async () => {
        if (call.op !== 'notes.propose') return core.httpApi(call)
        if (reviewing.current === core) throw new Error('E_AI_BATCH_BUSY')
        if (!editingAllowed()) throw new Error('E_LICENCE_REQUIRED')
        const result = (await core.httpApi(call)) as { id: string }
        try {
          const preview = await core.pendingAgentBatch(result.id)
          if (!current || !editingAllowed()) throw new Error('E_HTTP_API_UNAVAILABLE')
          reviewing.current = core
          setReview({ core, preview })
        } catch (error) {
          await core.cancelAgentBatch(result.id).catch(() => {})
          throw error
        }
        return result
      })
    if (DEVOT_UI_TEST) {
      // No Rust in the UI tests' build: a test hands a call in as a page event and hears the answer as another.
      const take = httpApiHost({
        applyToOpenNote,
        run,
        reply: async (id, result, error) => {
          window.dispatchEvent(
            new CustomEvent(HTTP_API_DONE_TEST, { detail: { id, result, error } }),
          )
        },
        wrote: (notes) => window.dispatchEvent(dbChanged(notes, 'api')),
      })
      const onCall = (e: Event) => void take((e as CustomEvent<unknown>).detail)
      window.addEventListener(HTTP_API_EVENT, onCall)
      return () => {
        current = false
        window.removeEventListener(HTTP_API_EVENT, onCall)
      }
    }
    const take = httpApiHost({
      applyToOpenNote,
      run,
      reply: (id, result, error) => invoke('http_api_done', { id, result, error }),
      wrote: (notes) => window.dispatchEvent(dbChanged(notes, 'api')),
    })
    const listening = listenHere<unknown>(HTTP_API_EVENT, (e) => void take(e.payload))
    void listening.ready.then(() => {
      if (listening.stopped()) return
      // Only now does the MCP bridge's socket open, so no call waits on a window still loading.
      invoke('http_api_listening').catch((e: unknown) =>
        console.warn('W_HTTP_API_LISTENING_FAILED', errorCode(e)),
      )
    })
    return () => {
      current = false
      listening.stop()
    }
  }, [core, applyToOpenNote])
  return review && review.core === core ? { preview: review.preview, close } : undefined
}

/** `devot append` (cliAppend.ts): answered only once the note is saved, so the command's success means the text is on disk. */
export function useCliAppend(
  core: Core | undefined,
  refresh: (c: Core) => Promise<unknown>,
  applyToOpenNote: (noteId: string, update: Uint8Array) => void,
  dailySettings: () => DailyNotesSettings,
) {
  useEffect(() => {
    if (!core || DEVOT_UI_TEST) return
    const take = cliAppendHost({
      run: (request) =>
        hostRequest(core, async () => {
          if (!editingAllowed()) throw new Error('E_LICENCE_REQUIRED')
          const id = await resolveAppendTarget(
            request.target,
            () => core.list(),
            async () => (await core.openTodaysNote(dailySettings(), Date.now(), true)).id,
          )
          const update = await core.appendToNote(id, request.text, {
            position: request.position,
            ...(request.heading === null ? {} : { heading: request.heading }),
          })
          applyToOpenNote(id, update)
          await core.flush()
          await refresh(core)
        }),
      claim: (id) => invoke('cli_append_claim', { id }),
      reply: (id, error) => invoke('cli_append_done', { id, error }),
    })
    const listening = listenHere<unknown>(CLI_APPEND_EVENT, (e) => void take(e.payload))
    // Listening first, then asking for what waits: no request is lost between.
    void listening.ready
      .then(() => (listening.stopped() ? [] : invoke<unknown>('cli_append_take')))
      .then(
        (held) => {
          if (!listening.stopped() && Array.isArray(held)) {
            held.forEach((request) => void take(request))
          }
        },
        (e: unknown) => console.warn('W_CLI_APPEND_TAKE_FAILED', errorCode(e)),
      )
    return listening.stop
  }, [core, refresh, applyToOpenNote, dailySettings])
}
