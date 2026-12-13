//! One gate for every Mac window. Only the native Unlock button can ask to open it.

#[cfg(any(target_os = "macos", test))]
pub(crate) struct Gate {
    pub enabled: bool,
    pub locked: bool,
    pending: Option<u64>,
    sequence: u64,
}

#[cfg(any(target_os = "macos", test))]
impl Gate {
    pub fn new(enabled: bool) -> Self {
        Self {
            enabled,
            locked: enabled,
            pending: None,
            sequence: 0,
        }
    }

    pub fn leave(&mut self) {
        self.locked = self.enabled;
        self.pending = None;
    }

    pub fn begin(&mut self, change: Option<bool>) -> Option<u64> {
        if self.pending.is_some() || self.locked != change.is_none() {
            return None;
        }
        self.sequence += 1;
        self.pending = Some(self.sequence);
        self.pending
    }

    pub fn finish(&mut self, id: u64, change: Option<bool>, success: bool) -> bool {
        if self.pending != Some(id) {
            return false;
        }
        self.pending = None;
        if success {
            self.enabled = change.unwrap_or(self.enabled);
            self.locked = false;
        }
        success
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
    fn opt_in_and_out_both_require_authentication() {
        let mut gate = Gate::new(false);
        gate.leave();
        assert!(!gate.locked);
        let id = gate.begin(Some(true)).unwrap();
        assert!(!gate.finish(id, Some(true), false));
        assert!(!gate.enabled);
        let id = gate.begin(Some(true)).unwrap();
        assert!(gate.finish(id, Some(true), true));
        assert!(gate.enabled && !gate.locked);
        let id = gate.begin(Some(false)).unwrap();
        gate.leave();
        assert!(!gate.finish(id, Some(false), true));
        assert!(gate.enabled && gate.locked);
        assert!(gate.begin(Some(false)).is_none());
    }

    #[test]
    fn launch_cancel_retry_and_late_replies_fail_closed() {
        let mut gate = Gate::new(true);
        assert!(gate.locked);
        let first = gate.begin(None).unwrap();
        assert!(gate.begin(None).is_none());
        assert!(!gate.finish(first, None, false));
        assert!(gate.locked);
        let second = gate.begin(None).unwrap();
        gate.leave();
        let last = gate.begin(None).unwrap();
        assert!(!gate.finish(second, None, true));
        assert!(gate.locked);
        assert!(gate.finish(last, None, true));
        assert!(!gate.locked);
        gate.leave();
        assert!(gate.locked);
    }
}
