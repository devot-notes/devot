//! Lock at the application boundary, not when focus moves between Devot windows.
//! Hide the WKWebViews themselves, leaving their editors and pending writes alive.

use std::cell::RefCell;
use std::ptr::NonNull;

use block2::RcBlock;
use objc2::rc::{Retained, Weak};
use objc2::runtime::Bool;
use objc2::{MainThreadMarker, MainThreadOnly, define_class, msg_send, sel};
use objc2_app_kit::{
    NSApplication, NSApplicationActivationPolicy, NSApplicationDidBecomeActiveNotification,
    NSApplicationDidHideNotification, NSApplicationDidResignActiveNotification,
    NSAutoresizingMaskOptions as Mask, NSButton, NSRunningApplication, NSWorkspace,
    NSWorkspaceDidActivateApplicationNotification, NSWorkspaceScreensDidSleepNotification,
    NSWorkspaceSessionDidResignActiveNotification, NSWorkspaceWillSleepNotification,
};
use objc2_foundation::{
    NSDistributedNotificationCenter, NSError, NSNotification, NSNotificationCenter,
    NSNotificationName, NSNotificationSuspensionBehavior, NSObject, NSObjectProtocol,
    NSOperationQueue, NSPoint, NSString, NSUserDefaults,
};
use objc2_local_authentication::{LAContext, LAPolicy};
use objc2_web_kit::WKWebView;
use tokio::sync::oneshot::Sender;

use crate::app_lock::{Gate, access_state};
use crate::strings;

const KEY: &str = "DevotAppLock";

pub(crate) fn enabled() -> bool {
    NSUserDefaults::standardUserDefaults().boolForKey(&NSString::from_str(KEY))
}

thread_local! {
    static GATE: RefCell<Gate> = RefCell::new(Gate::new(enabled()));
    static WINDOWS: RefCell<Vec<Window>> = const { RefCell::new(Vec::new()) };
    static PROMPT: RefCell<Option<Prompt>> = const { RefCell::new(None) };
    static APP: RefCell<Option<tauri::AppHandle>> = const { RefCell::new(None) };
}

struct Prompt {
    context: Retained<LAContext>,
    answer: Option<Sender<bool>>,
}

pub(crate) fn locked() -> bool {
    GATE.with_borrow(|gate| gate.locked)
}

fn publish_lock() {
    let locked = locked();
    access_state().set_locked(locked);
    if let Some(app) = APP.with_borrow(Clone::clone) {
        crate::deep_link::app_lock_changed(&app, locked);
    }
}

pub(crate) fn change(enabled: bool, answer: Sender<bool>) {
    authenticate(Some(enabled), Some(answer));
}

fn authenticate(change: Option<bool>, answer: Option<Sender<bool>>) {
    let Some(id) = GATE.with_borrow_mut(|gate| gate.begin(change)) else {
        return;
    };
    let reason = if change.is_some() {
        strings::native().change_app_lock
    } else {
        strings::native().unlock_devot
    };
    let reply = RcBlock::new(move |ok: Bool, _: *mut NSError| {
        let success = ok.as_bool();
        let done = RcBlock::new(move || complete(id, change, success));
        // SAFETY: only the attempt number and booleans cross threads; all UI state stays on main.
        unsafe { NSOperationQueue::mainQueue().addOperationWithBlock(&done) };
    });
    // SAFETY: fresh LAContext for this attempt only, retained until the reply or departure.
    let context = unsafe { LAContext::new() };
    PROMPT.replace(Some(Prompt {
        context: context.clone(),
        answer,
    }));
    // SAFETY: the reply is sendable, the reason nonempty. The OS offers Touch ID first and
    // handles password fallback itself when biometrics are unavailable or locked out.
    unsafe {
        context.evaluatePolicy_localizedReason_reply(
            LAPolicy::DeviceOwnerAuthentication,
            &NSString::from_str(reason),
            &reply,
        );
    }
}

fn complete(id: u64, change: Option<bool>, success: bool) {
    let Some(mtm) = MainThreadMarker::new() else {
        return;
    };
    let app = NSApplication::sharedApplication(mtm);
    let Some(accepted) =
        GATE.with_borrow_mut(|gate| gate.reply(id, change, success, app.isActive()))
    else {
        if GATE.with_borrow(|gate| {
            gate.should_reactivate(
                id,
                app.activationPolicy() == NSApplicationActivationPolicy::Accessory,
            )
        }) {
            if another_regular_app_is_front() {
                leave();
                return;
            }
            // AppKit normally restores a Regular app after the password prompt. An Accessory
            // app has to request activation itself, while this authenticated attempt is current.
            #[allow(deprecated)]
            app.activateIgnoringOtherApps(true);
        }
        return;
    };
    let Some(prompt) = PROMPT.take() else { return };
    if accepted {
        if let Some(value) = change {
            NSUserDefaults::standardUserDefaults().setBool_forKey(value, &NSString::from_str(KEY));
        }
        refresh();
        publish_lock();
    }
    if let Some(answer) = prompt.answer {
        let _ = answer.send(accepted);
    }
}

fn activate() {
    let deferred = GATE.with_borrow(|gate| gate.deferred);
    if let Some((id, change)) = deferred {
        complete(id, change, true);
    }
}

fn resign() {
    // The system password panel takes focus too. Conceal now, but keep its LAContext alive.
    GATE.with_borrow_mut(Gate::resign);
    publish_lock();
    conceal();
}

fn conceal() {
    if locked() {
        refresh();
        super::print::cancel_preview();
        super::text::stop_synthesizer();
        let views: Vec<_> = WINDOWS.with_borrow(|windows| {
            windows
                .iter()
                .filter_map(|window| window.web.load())
                .collect()
        });
        for web in views {
            super::text::stop_web_view_speech(&web);
            if let Some(window) = web.window() {
                super::print::cancel_sheets(&window);
            }
        }
    }
}

fn switched_app() {
    if PROMPT.with_borrow(Option::is_some) && another_regular_app_is_front() {
        leave();
    }
}

fn another_regular_app_is_front() -> bool {
    NSWorkspace::sharedWorkspace()
        .frontmostApplication()
        .is_some_and(|front| {
            front.activationPolicy() == NSApplicationActivationPolicy::Regular
                && front != NSRunningApplication::currentApplication()
        })
}

fn leave() {
    GATE.with_borrow_mut(Gate::leave);
    publish_lock();
    if let Some(prompt) = PROMPT.take() {
        // SAFETY: our retained context; a queued reply cannot complete a later attempt.
        unsafe { prompt.context.invalidate() };
    }
    conceal();
}

pub(crate) fn observe(handle: &tauri::AppHandle) {
    APP.replace(Some(handle.clone()));
    publish_lock();
    let workspace = NSWorkspace::sharedWorkspace().notificationCenter();
    let app = NSNotificationCenter::defaultCenter();
    if let Some(mtm) = MainThreadMarker::new() {
        // SAFETY: the selector takes one notification and stays registered for the process.
        unsafe {
            let observer: Retained<UnlockTarget> = msg_send![mtm.alloc(), init];
            NSDistributedNotificationCenter::defaultCenter()
                .addObserver_selector_name_object_suspensionBehavior(
                    &observer,
                    sel!(screenLocked:),
                    Some(&NSString::from_str("com.apple.screenIsLocked")),
                    None,
                    NSNotificationSuspensionBehavior::DeliverImmediately,
                );
            std::mem::forget(observer);
        }
    }
    // SAFETY: these names are static AppKit constants.
    unsafe {
        watch(&app, NSApplicationDidResignActiveNotification, resign);
        watch(&app, NSApplicationDidBecomeActiveNotification, activate);
        watch(&app, NSApplicationDidHideNotification, leave);
        watch(
            &workspace,
            NSWorkspaceDidActivateApplicationNotification,
            switched_app,
        );
        watch(&workspace, NSWorkspaceScreensDidSleepNotification, leave);
        watch(
            &workspace,
            NSWorkspaceSessionDidResignActiveNotification,
            leave,
        );
        watch(&workspace, NSWorkspaceWillSleepNotification, leave);
    }
}

fn watch(center: &NSNotificationCenter, name: &NSNotificationName, action: fn()) {
    let block = RcBlock::new(move |_: NonNull<NSNotification>| action());
    // SAFETY: the center copies the block and calls it on the main queue for the process lifetime.
    let token = unsafe {
        center.addObserverForName_object_queue_usingBlock(
            Some(name),
            None,
            Some(&NSOperationQueue::mainQueue()),
            &block,
        )
    };
    std::mem::forget(token);
}

define_class!(
    // SAFETY: NSObject has no subclassing requirements; this target has no fields or Drop.
    #[unsafe(super(NSObject))]
    #[thread_kind = MainThreadOnly]
    #[name = "DevotUnlockTarget"]
    struct UnlockTarget;

    // SAFETY: NSObjectProtocol adds no requirements beyond NSObject's.
    unsafe impl NSObjectProtocol for UnlockTarget {}

    impl UnlockTarget {
        #[unsafe(method(unlock:))]
        fn unlock(&self, _sender: &NSButton) {
            authenticate(None, None);
        }

        #[unsafe(method(screenLocked:))]
        fn screen_locked(&self, _notification: &NSNotification) {
            leave();
        }
    }
);

struct Window {
    web: Weak<WKWebView>,
    note: bool,
    button: Retained<NSButton>,
    _target: Retained<UnlockTarget>,
}

pub(crate) fn protect<R: tauri::Runtime>(window: &tauri::WebviewWindow<R>) {
    let note = crate::note_window::note_of(window.label()).is_some();
    let installed = window.with_webview(move |webview| {
        // SAFETY: with_webview provides its live WKWebView on the main thread.
        let web = unsafe { &*webview.inner().cast::<WKWebView>() };
        if locked() {
            web.setHidden(true);
        }
        let Some(mtm) = MainThreadMarker::new() else {
            return;
        };
        // SAFETY: an NSObject subclass without fields; Window keeps this button target alive.
        let target: Retained<UnlockTarget> = unsafe { msg_send![mtm.alloc(), init] };
        // SAFETY: UnlockTarget implements unlock: with the standard button action signature.
        let button = unsafe {
            NSButton::buttonWithTitle_target_action(
                &NSString::from_str(strings::native().unlock_devot),
                Some(&target),
                Some(sel!(unlock:)),
                mtm,
            )
        };
        button.setKeyEquivalent(&NSString::from_str("\r"));
        button.setAutoresizingMask(
            Mask::ViewMinXMargin
                | Mask::ViewMaxXMargin
                | Mask::ViewMinYMargin
                | Mask::ViewMaxYMargin,
        );
        WINDOWS.with_borrow_mut(|windows| {
            windows.push(Window {
                web: Weak::new(web),
                note,
                button,
                _target: target,
            })
        });
        refresh();
    });
    if installed.is_err() {
        log::error!("E_APP_LOCK_INSTALL");
        let _ = window.destroy();
    }
}

fn refresh() {
    let hide = locked();
    WINDOWS.with_borrow_mut(|windows| {
        windows.retain(|window| {
            let Some(web) = window.web.load() else {
                return false;
            };
            let button = &window.button;
            if window.note
                && let Some(host) = web.window()
            {
                // The document title can change by relay while the window is locked.
                // SAFETY: the retained WKWebView is read on the main thread.
                let title = unsafe { web.title() }
                    .map(|s| s.to_string())
                    .unwrap_or_default();
                host.setTitle(&NSString::from_str(crate::note_window::window_title(
                    &title, hide,
                )));
            }
            if hide {
                web.setHidden(true);
                // SAFETY: AppKit's view hierarchy is read on main, while web is retained.
                if let Some(parent) = unsafe { web.superview() } {
                    button.setTitle(&NSString::from_str(strings::native().unlock_devot));
                    button.sizeToFit();
                    let size = parent.bounds().size;
                    let control = button.frame().size;
                    button.setFrameOrigin(NSPoint::new(
                        (size.width - control.width) / 2.0,
                        (size.height - control.height) / 2.0,
                    ));
                    parent.addSubview(button);
                    if let Some(host) = web.window() {
                        host.makeFirstResponder(Some(button));
                    }
                }
            } else if web.isHidden() {
                button.removeFromSuperview();
                web.setHidden(false);
                if let Some(host) = web.window() {
                    host.makeFirstResponder(Some(&web));
                }
            }
            true
        })
    });
}
