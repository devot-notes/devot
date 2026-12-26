#[tauri::command]
fn smoke_step(window: tauri::WebviewWindow, step: String) -> bool {
    use std::sync::atomic::{AtomicBool, Ordering};
    static READING: AtomicBool = AtomicBool::new(false);
    static RELOADED: AtomicBool = AtomicBool::new(false);
    static RESTORED: AtomicBool = AtomicBool::new(false);
    match (window.label(), step.as_str()) {
        ("main", "locked") => app_lock::access_state().set_locked(true),
        ("main", "unlocked") => app_lock::access_state().set_locked(false),
        ("main", "waiting") => return READING.load(Ordering::SeqCst),
        ("main-1", "reading") => READING.store(true, Ordering::SeqCst),
        ("main-1", "file-done") => (),
        ("main-1", "prepared") => (),
        ("main-1", "stopped") => (),
        ("main-1", "reloaded") => RELOADED.store(true, Ordering::SeqCst),
        ("main", "restored") => RESTORED.store(true, Ordering::SeqCst),
        _ => {
            eprintln!("{} unexpected smoke step {step}", window.label());
            std::process::exit(1)
        }
    }
    println!("{} {step}", window.label());
    if RESTORED.load(Ordering::SeqCst) && RELOADED.load(Ordering::SeqCst) {
        std::process::exit(0)
    }
    true
}

pub fn smoke_restore() {
    let data = Path::new(env!("CARGO_MANIFEST_DIR")).join("fixture");
    std::fs::create_dir(&data).unwrap();
    let path = data.join(startup::DB_FILE);
    let (lock, db) = startup::open_data(&data).unwrap();
    backups::take(
        &path,
        &data.join(backups::DIR),
        logs::now_ms(),
        backups::Kind::Backup,
    )
    .unwrap();
    std::thread::spawn(|| {
        std::thread::sleep(std::time::Duration::from_secs(40));
        eprintln!("restore smoke timed out");
        std::process::exit(1)
    });
    tauri::Builder::default()
        .manage(lock)
        .manage(db)
        .manage(backups::Backups::new(&data, &path))
        .invoke_handler(tauri::generate_handler![
            smoke_step,
            backups::backups_list,
            backups::backup_restore,
            backups::backup_restore_ready,
            commands::notes::library_health,
            commands::search_index::retry_attachment_text,
            commands::notes::library_revision,
            commands::notes::note_get,
            commands::notes::note_open,
            commands::notes::note_put,
            commands::notes::note_put_meta,
            commands::notes::notes_summaries,
            commands::books::books_list,
            commands::tags::tags_list,
            commands::revisions::revisions_list,
            commands::notes::notes_list,
            commands::revisions::revision_put,
        ])
        .setup(|app| {
            for label in ["main", "main-1"] {
                tauri::WebviewWindowBuilder::new(app, label, tauri::WebviewUrl::default())
                    .incognito(true)
                    .visible(false)
                    .focused(false)
                    .build()?;
            }
            Ok(())
        })
        .run(data_folder::context())
        .unwrap();
}
