import type { ReactNode } from 'react'
import { BackupNotice } from '../BackupNotice'
import { changeMessage } from '../changeMessage'
import { failureText } from '../failure'
import { ImageActionNotice, ImageNotice } from '../ImageNotice'
import { t } from '../i18n'
import { Notice, Notices } from '../Notices'
import type { SyncSnapshot } from '../sync'
import { SyncNotice } from '../SyncNotice'
import { ActivationBar, TrialEndedBar, TrialReminder } from '../TrialNotices'

/** A notice the window holds by code until it is dismissed. */
export interface HeldNotice<T = string> {
  code: T | undefined
  dismiss: () => void
}

/** The main window's notices, in the order they stack. */
export function WindowNotices(props: {
  save: ReactNode
  backup: HeldNotice & { backupsOpen: boolean; show: () => void }
  syncSnapshot: SyncSnapshot
  merge?: { review: () => void; dismiss: () => void } | undefined
  exported: ReactNode
  searchIndex: ReactNode
  mirror: ReactNode
  updates: ReactNode
  change: HeldNotice
  undoDropped: ReactNode
  batch: ReactNode
  aiAccess: ReactNode
  /** The core worker failed after it started; the window keeps running with it. */
  coreFailure: HeldNotice
  ai: ReactNode
  images: HeldNotice<string[]>
  link: ReactNode
  licence: ReactNode
  plugins: ReactNode
}) {
  const { backup, change, coreFailure, images } = props
  return (
    <Notices>
      <ActivationBar />
      <TrialEndedBar />
      <TrialReminder />
      {props.save}
      {backup.code && !backup.backupsOpen ? (
        <BackupNotice
          code={backup.code}
          onShow={() => {
            backup.dismiss()
            backup.show()
          }}
          onDismiss={backup.dismiss}
        />
      ) : null}
      <SyncNotice snapshot={props.syncSnapshot} />
      {props.merge && (
        <Notice role="status" text={t('history.merged')} onDismiss={props.merge.dismiss}>
          <button type="button" className="button" onClick={props.merge.review}>
            {t('history.reviewMerge')}
          </button>
        </Notice>
      )}
      {props.exported}
      {props.searchIndex}
      {props.mirror}
      {props.updates}
      {change.code ? <Notice text={changeMessage(change.code)} onDismiss={change.dismiss} /> : null}
      {props.undoDropped}
      {props.batch}
      {props.aiAccess}
      {coreFailure.code ? (
        <Notice
          text={failureText('core.failed', coreFailure.code)}
          onDismiss={coreFailure.dismiss}
        />
      ) : null}
      {props.ai}
      {images.code ? <ImageNotice codes={images.code} onDismiss={images.dismiss} /> : null}
      <ImageActionNotice />
      {props.link}
      {props.licence}
      {props.plugins}
    </Notices>
  )
}
