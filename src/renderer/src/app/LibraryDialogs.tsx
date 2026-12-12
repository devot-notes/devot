import { lazy, Suspense } from 'react'
import type { BookNode } from '../../../core/books'
import type { Core } from '../core-client'
import { t } from '../i18n'
import { useModalDialog } from '../modalDialog'
import { RestoreSyncChoice } from '../RestoreSyncChoice'
import type { useSheets } from '../sheets'
import type { Selection } from '../Sidebar'
import type { SyncSnapshot } from '../sync'

const BackupsDialog = lazy(() =>
  import('../BackupsDialog').then((module) => ({ default: module.BackupsDialog })),
)

const ImportDialog = lazy(() =>
  import('../ImportDialog').then((module) => ({ default: module.ImportDialog })),
)

function BackupsLoading({ onCancel }: { onCancel: () => void }) {
  const dialog = useModalDialog({ onCancel, followClose: true })
  return (
    <dialog {...dialog} className="sheet backups" aria-label={t('backups.title')}>
      <h2 className="sheet-title">{t('backups.title')}</h2>
      <div className="confirm-actions">
        <button type="button" className="button" onClick={onCancel}>
          {t('dialog.cancel')}
        </button>
      </div>
    </dialog>
  )
}

/** Import, Backups, and the choice a restore leaves for sync: the sheets that act on the whole library. */
export function LibraryDialogs({
  sheets,
  tree,
  library,
  editing,
  syncCore,
  syncSnapshot,
}: {
  sheets: ReturnType<typeof useSheets>
  tree: BookNode[]
  library: Selection
  editing: boolean
  /** The core, in the window that runs sync. */
  syncCore: Core | undefined
  syncSnapshot: SyncSnapshot
}) {
  const { importJob, importKey, startImport, closeImport, backupsOpen, restore, closeBackups } =
    sheets
  return (
    <>
      {importJob ? (
        <Suspense fallback={null}>
          <ImportDialog
            key={importKey}
            job={importJob}
            tree={tree}
            initialDestination={library.kind === 'book' ? library.id : null}
            onImport={startImport}
            onClose={closeImport}
          />
        </Suspense>
      ) : null}
      {backupsOpen ? (
        <Suspense fallback={<BackupsLoading onCancel={closeBackups} />}>
          <BackupsDialog onRestore={restore} onClose={closeBackups} readOnly={!editing} />
        </Suspense>
      ) : null}
      {syncCore ? (
        <RestoreSyncChoice
          snapshot={syncSnapshot}
          onChoose={(choice) => syncCore.syncAfterRestore(choice)}
        />
      ) : null}
    </>
  )
}
