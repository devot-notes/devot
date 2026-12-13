//! One gate for every Mac window. Only the native Unlock button can ask to open it.

#[cfg(any(target_os = "macos", test))]
use std::sync::atomic::{AtomicU64, Ordering};

#[derive(Clone, Copy, PartialEq, Eq)]
pub(crate) struct Access(#[cfg(any(target_os = "macos", test))] u64);

#[cfg(any(target_os = "macos", test))]
pub(crate) struct AccessState(AtomicU64);

#[cfg(any(target_os = "macos", test))]
impl AccessState {
    pub(crate) fn new(locked: bool) -> Self {
        Self(AtomicU64::new(u64::from(locked)))
    }

    // Only the main thread publishes transitions. Workers can validate their grant at any time.
    pub(crate) fn set_locked(&self, locked: bool) {
        let value = self.0.load(Ordering::Acquire);
        if (value & 1) != u64::from(locked) {
            self.0.store(value.wrapping_add(1), Ordering::Release);
        }
    }

    fn grant(&self) -> Option<Access> {
        let value = self.0.load(Ordering::Acquire);
        value.is_multiple_of(2).then_some(Access(value))
    }

    fn allows(&self, access: Access) -> bool {
        self.grant() == Some(access)
    }
}

#[cfg(target_os = "macos")]
pub(crate) fn access_state() -> &'static AccessState {
    static STATE: std::sync::OnceLock<AccessState> = std::sync::OnceLock::new();
    STATE.get_or_init(|| AccessState::new(crate::native::macos::app_lock::enabled()))
}

impl Access {
    pub(crate) fn grant() -> Result<Self, &'static str> {
        #[cfg(target_os = "macos")]
        return access_state().grant().ok_or("E_APP_LOCKED");
        #[cfg(all(not(target_os = "macos"), test))]
        return Ok(Self(0));
        #[cfg(all(not(target_os = "macos"), not(test)))]
        Ok(Self())
    }

    pub(crate) fn check(self) -> Result<(), &'static str> {
        #[cfg(target_os = "macos")]
        if !access_state().allows(self) {
            return Err("E_APP_LOCKED");
        }
        Ok(())
    }

    pub(crate) fn panel<R: tauri::Runtime>(
        self,
        app: &tauri::AppHandle<R>,
        open: impl FnOnce() + Send + 'static,
    ) -> Result<(), &'static str> {
        self.check()?;
        #[cfg(target_os = "macos")]
        return app
            .run_on_main_thread(move || {
                if self.check().is_ok() {
                    open();
                }
            })
            .map_err(|_| "E_NATIVE_MAIN_THREAD_UNAVAILABLE");
        #[cfg(not(target_os = "macos"))]
        {
            let _ = app;
            open();
            Ok(())
        }
    }

    pub(crate) fn panel_result<T>(self, value: Option<T>) -> Option<T> {
        value.filter(|_| self.check().is_ok())
    }

    pub(crate) async fn panel_answer<T>(
        self,
        answer: tokio::sync::oneshot::Receiver<Option<T>>,
        error: &'static str,
    ) -> Result<Option<T>, &'static str> {
        let result = answer.await;
        if self.check().is_err() {
            return Ok(None);
        }
        result.map_err(|_| error)
    }

    pub(crate) fn write(
        self,
        folder: &crate::atomic_file::Folder,
        name: impl AsRef<std::ffi::OsStr>,
        from: &mut dyn std::io::Read,
        place: crate::atomic_file::Place,
    ) -> std::io::Result<()> {
        struct Reader<'a>(Access, &'a mut dyn std::io::Read);

        impl std::io::Read for Reader<'_> {
            fn read(&mut self, buffer: &mut [u8]) -> std::io::Result<usize> {
                self.0.check().map_err(std::io::Error::other)?;
                self.1.read(buffer)
            }
        }

        let check = || self.check().map_err(std::io::Error::other);
        check()?;
        let mut temp = folder.temporary_file(crate::atomic_file::temporary_name())?;
        temp.write_from(&mut Reader(self, from))?;
        temp.place_if(folder, name, place, check)
    }

    pub(crate) fn replace(self, path: &std::path::Path, mut bytes: &[u8]) -> std::io::Result<()> {
        use crate::atomic_file::{Folder, Place};
        let (parent, name) = path
            .parent()
            .zip(path.file_name())
            .ok_or(std::io::ErrorKind::InvalidInput)?;
        self.write(&Folder::open(parent)?, name, &mut bytes, Place::Replace)
    }
}

#[cfg(any(target_os = "macos", test))]
pub(crate) struct Gate {
    pub enabled: bool,
    pub locked: bool,
    pending: Option<u64>,
    pub deferred: Option<(u64, Option<bool>)>,
    sequence: u64,
}

#[cfg(any(target_os = "macos", test))]
impl Gate {
    pub fn new(enabled: bool) -> Self {
        Self {
            enabled,
            locked: enabled,
            pending: None,
            deferred: None,
            sequence: 0,
        }
    }

    pub fn resign(&mut self) {
        self.locked = self.enabled;
    }

    pub fn leave(&mut self) {
        self.resign();
        self.pending = None;
        self.deferred = None;
    }

    pub fn begin(&mut self, change: Option<bool>) -> Option<u64> {
        if self.pending.is_some() || self.locked != change.is_none() {
            return None;
        }
        self.sequence += 1;
        self.pending = Some(self.sequence);
        self.pending
    }

    pub fn reply(
        &mut self,
        id: u64,
        change: Option<bool>,
        success: bool,
        active: bool,
    ) -> Option<bool> {
        if self.pending != Some(id) {
            return None;
        }
        // LocalAuthentication may reply before AppKit returns focus to Devot.
        if success && !active {
            self.deferred = Some((id, change));
            return None;
        }
        self.deferred = None;
        self.pending = None;
        if success {
            self.enabled = change.unwrap_or(self.enabled);
            self.locked = false;
        }
        Some(success)
    }

    pub fn should_reactivate(&self, id: u64, accessory: bool) -> bool {
        accessory && self.deferred.is_some_and(|(attempt, _)| attempt == id)
    }
}

#[tauri::command]
pub fn app_lock_get() -> Option<bool> {
    #[cfg(target_os = "macos")]
    return Some(crate::native::macos::app_lock::enabled());
    #[cfg(not(target_os = "macos"))]
    None
}

#[tauri::command]
pub async fn app_lock_set(app: tauri::AppHandle, enabled: bool) -> Result<bool, &'static str> {
    #[cfg(target_os = "macos")]
    {
        let (send, receive) = tokio::sync::oneshot::channel();
        app.run_on_main_thread(move || crate::native::macos::app_lock::change(enabled, send))
            .map_err(|_| "E_APP_LOCK_UNAVAILABLE")?;
        if receive.await.unwrap_or(false) {
            return Ok(enabled);
        }
    }
    #[cfg(not(target_os = "macos"))]
    let _ = (app, enabled);
    Err("E_APP_LOCK_AUTH")
}

#[cfg(test)]
mod tests {
    use super::Gate;

    #[test]
    fn accessory_auth_can_request_focus_only_for_a_current_deferred_success() {
        let mut gate = Gate::new(true);
        let attempt = gate.begin(None).unwrap();
        assert!(!gate.should_reactivate(attempt, true));
        assert_eq!(gate.reply(attempt, None, true, false), None);
        assert!(gate.should_reactivate(attempt, true));
        assert!(!gate.should_reactivate(attempt, false));
        assert!(gate.locked);
        gate.leave();
        assert!(!gate.should_reactivate(attempt, true));
        assert_eq!(gate.reply(attempt, None, true, true), None);
        let retry = gate.begin(None).unwrap();
        assert_eq!(gate.reply(retry, None, true, false), None);
        assert!(gate.should_reactivate(retry, true));
        assert_eq!(gate.reply(retry, None, true, true), Some(true));
        assert!(!gate.locked);
    }

    #[test]
    fn a_lock_cycle_invalidates_in_flight_panel_and_export_access() {
        use super::AccessState;

        let state = AccessState::new(false);
        let access = state.grant().unwrap();
        assert!(state.allows(access));
        state.set_locked(true);
        assert!(state.grant().is_none());
        assert!(!state.allows(access));
        state.set_locked(false);
        assert!(!state.allows(access));
        assert!(state.allows(state.grant().unwrap()));
    }

    #[test]
    fn password_prompt_can_take_focus_before_opt_in_unlock_or_opt_out() {
        let mut gate = Gate::new(false);
        let enable = gate.begin(Some(true)).unwrap();
        gate.resign();
        assert_eq!(gate.reply(enable, Some(true), true, false), None);
        assert!(!gate.enabled);
        assert_eq!(gate.deferred, Some((enable, Some(true))));
        assert_eq!(gate.reply(enable, Some(true), true, true), Some(true));
        gate.resign();
        assert!(gate.locked);
        let unlock = gate.begin(None).unwrap();
        gate.resign();
        assert_eq!(gate.reply(unlock, None, true, false), None);
        assert!(gate.locked);
        assert_eq!(gate.reply(unlock, None, true, true), Some(true));
        assert!(!gate.locked);
        let disable = gate.begin(Some(false)).unwrap();
        gate.resign();
        assert!(gate.locked);
        assert_eq!(gate.reply(disable, Some(false), true, true), Some(true));
        assert!(!gate.enabled && !gate.locked);
    }

    #[test]
    fn a_real_departure_discards_even_a_success_awaiting_focus() {
        let mut gate = Gate::new(true);
        let unlock = gate.begin(None).unwrap();
        gate.resign();
        assert_eq!(gate.reply(unlock, None, true, false), None);
        gate.leave();
        assert!(gate.deferred.is_none());
        assert_eq!(gate.reply(unlock, None, true, true), None);
        assert!(gate.locked);
        let retry = gate.begin(None).unwrap();
        gate.resign();
        assert_eq!(gate.reply(retry, None, false, false), Some(false));
        assert!(gate.locked && gate.begin(None).is_some());
    }

    #[test]
    fn opt_in_and_out_both_require_authentication() {
        let mut gate = Gate::new(false);
        gate.leave();
        assert!(!gate.locked);
        let id = gate.begin(Some(true)).unwrap();
        assert_eq!(gate.reply(id, Some(true), false, true), Some(false));
        assert!(!gate.enabled);
        let id = gate.begin(Some(true)).unwrap();
        assert_eq!(gate.reply(id, Some(true), true, true), Some(true));
        assert!(gate.enabled && !gate.locked);
        let id = gate.begin(Some(false)).unwrap();
        gate.leave();
        assert_eq!(gate.reply(id, Some(false), true, true), None);
        assert!(gate.enabled && gate.locked);
        assert!(gate.begin(Some(false)).is_none());
    }

    #[test]
    fn launch_cancel_retry_and_late_replies_fail_closed() {
        let mut gate = Gate::new(true);
        assert!(gate.locked);
        let first = gate.begin(None).unwrap();
        assert!(gate.begin(None).is_none());
        assert_eq!(gate.reply(first, None, false, true), Some(false));
        assert!(gate.locked);
        let second = gate.begin(None).unwrap();
        gate.leave();
        let last = gate.begin(None).unwrap();
        assert_eq!(gate.reply(second, None, true, true), None);
        assert!(gate.locked);
        assert_eq!(gate.reply(last, None, true, true), Some(true));
        assert!(!gate.locked);
        gate.leave();
        assert!(gate.locked);
    }
}
