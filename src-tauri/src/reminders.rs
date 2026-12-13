//! A timed Markdown task owns one pending system notification. The system keeps
//! the queue while Devot isn't running; a fresh view of saved notes repairs it.
use std::collections::HashSet;

use crate::{hash::sha256_hex, storage::timed_tasks};

const PREFIX: &str = "devot-task-";
const LIMIT: usize = 64;

#[derive(Debug, PartialEq, Eq)]
pub(crate) struct Reminder {
    pub id: String,
    pub text: String,
    pub when: [isize; 5],
}

pub(crate) fn plan(
    notes: Vec<(String, String)>,
    pending: Vec<String>,
    mut future: impl FnMut([isize; 5]) -> bool,
) -> (Vec<String>, Vec<Reminder>, Option<[isize; 5]>) {
    let mut tasks = Vec::new();
    for (note, body) in notes {
        for (index, (text, when)) in timed_tasks(&body).into_iter().enumerate() {
            let hash = sha256_hex(format!("{note}:{index}:{when:?}:{text}").as_bytes());
            tasks.push(Reminder {
                id: format!("{PREFIX}{hash}"),
                text,
                when,
            });
        }
    }
    tasks.sort_unstable_by(|a, b| a.when.cmp(&b.when).then_with(|| a.id.cmp(&b.id)));
    let mut stale: HashSet<_> = pending
        .into_iter()
        .filter(|id| id.starts_with(PREFIX))
        .collect();
    let mut queue: Vec<_> = tasks
        .into_iter()
        .filter(|r| future(r.when))
        .take(LIMIT + 1)
        .collect();
    // Refill as soon as the first notification makes room, even without a note edit.
    let refill = (queue.len() > LIMIT).then(|| queue[0].when);
    queue.truncate(LIMIT);
    queue.retain(|r| !stale.remove(&r.id));
    (stale.into_iter().collect(), queue, refill)
}

async fn wait_for_access(wake: &tokio::sync::Notify, authorized: fn() -> bool) {
    while !tauri::async_runtime::spawn_blocking(authorized)
        .await
        .unwrap_or(false)
    {
        wake.notified().await;
    }
}

#[cfg(any(target_os = "macos", target_os = "ios"))]
pub(crate) fn start(db: crate::storage::Db) {
    use crate::native::ios::notifications;
    use std::time::Duration;
    notifications::install();
    tauri::async_runtime::spawn(async move {
        wait_for_access(&notifications::CHECK_ACCESS, notifications::authorized).await;
        let mut last = None;
        let mut refill = None;
        loop {
            let snapshot = db.call_quietly(crate::storage::Store::reminder_notes).await;
            if let Ok(versions) = snapshot {
                if last.as_ref() != Some(&versions) {
                    let ids: Vec<_> = versions.iter().map(|(id, _)| id.clone()).collect();
                    last = None;
                    if let Ok(notes) = db.call_quietly(move |store| store.note_bodies(&ids)).await
                        && let Ok(Some(next)) = tauri::async_runtime::spawn_blocking(move || {
                            notifications::refresh(notes)
                        })
                        .await
                    {
                        last = Some(versions);
                        refill = next;
                    }
                }
            } else {
                last = None;
            }
            if last.is_none() {
                log::warn!("W_TASK_REMINDERS");
                let _ = tokio::time::timeout(Duration::from_secs(60), db.changed()).await;
            } else if let Some(at) = refill {
                if tokio::time::timeout_at(at, db.changed()).await.is_err() {
                    last = None;
                }
            } else {
                db.changed().await;
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn returning_from_settings_rechecks_permission_before_scheduling() {
        use std::sync::atomic::{AtomicUsize, Ordering};
        static CHECKS: AtomicUsize = AtomicUsize::new(0);
        let wake = tokio::sync::Notify::new();
        wake.notify_one();
        tauri::async_runtime::block_on(wait_for_access(&wake, || {
            CHECKS.fetch_add(1, Ordering::Relaxed) > 0
        }));
        assert_eq!(CHECKS.load(Ordering::Relaxed), 2);
    }

    #[test]
    fn changes_replace_requests_and_completion_or_deletion_cancels_them() {
        let notes = |line: &str| vec![("id".into(), line.into())];
        let line = "- [ ] Send report @due(2030-06-05 09:30)";
        let (_, first, _) = plan(notes(line), vec![], |_| true);
        assert_eq!(first.len(), 1);
        assert_eq!(first[0].text, "Send report");
        let id = first[0].id.clone();
        assert_eq!(
            plan(notes(line), vec![id.clone()], |_| true),
            (vec![], vec![], None)
        );
        for body in [
            notes(&line.replace("[ ]", "[x]")),
            notes("- [ ] Send report"),
            vec![],
        ] {
            assert_eq!(
                plan(body, vec![id.clone(), "other".into()], |_| true),
                (vec![id.clone()], vec![], None)
            );
        }
        let (remove, add, _) = plan(
            notes(&line.replace("09:30", "12:00")),
            vec![id.clone()],
            |_| true,
        );
        assert_eq!(remove, [id]);
        assert_eq!(add[0].when, [2030, 6, 5, 12, 0]);
    }

    #[test]
    fn retains_only_the_nearest_future_tasks_and_distinguishes_duplicates() {
        let body = "- [ ] Later @due(2031-01-01 09:30)\n- [ ] Earlier @due(2029-01-01 09:30)\n"
            .to_owned()
            + &"- [ ] Repeat @due(2030-01-01 09:30)\n".repeat(65);
        let (_, add, refill) = plan(vec![("a".into(), body)], vec![], |when| when[0] >= 2030);
        assert_eq!(refill, Some([2030, 1, 1, 9, 30]));
        assert_eq!(add.len(), LIMIT);
        assert!(add.iter().all(|r| r.when[0] == 2030));
        assert_ne!(add[0].id, add[1].id);
    }
}
