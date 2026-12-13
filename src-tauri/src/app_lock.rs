//! One gate for every Mac window. Only the native Unlock button can ask to open it.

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
