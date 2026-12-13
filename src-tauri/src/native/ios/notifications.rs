//! UserNotifications is shared by macOS and iOS. Only the explicit Save action
//! requests access. All waits for system callbacks run on a blocking worker.
use std::cell::OnceCell;
use std::ptr::NonNull;
use std::sync::mpsc::channel;
use std::time::Duration;

use crate::{native::guarded, reminders, strings};
use block2::{DynBlock, RcBlock};
use objc2::rc::{Retained, autoreleasepool};
use objc2::runtime::{Bool, ProtocolObject};
use objc2::{ClassType, define_class, msg_send};
use objc2_foundation::{
    NSArray, NSBundle, NSCalendar, NSCalendarIdentifierGregorian, NSDateComponents, NSError,
    NSObject, NSObjectProtocol, NSString,
};
use objc2_user_notifications::{
    UNAuthorizationOptions, UNAuthorizationStatus, UNCalendarNotificationTrigger,
    UNMutableNotificationContent, UNNotification, UNNotificationPresentationOptions,
    UNNotificationRequest, UNNotificationSettings, UNNotificationSound, UNUserNotificationCenter,
    UNUserNotificationCenterDelegate,
};

pub(crate) static CHECK_ACCESS: tokio::sync::Notify = tokio::sync::Notify::const_new();
const WAIT: Duration = Duration::from_secs(10);

define_class!(
    // SAFETY: NSObject imposes no subclassing requirements. No fields or Drop.
    #[unsafe(super(NSObject))]
    #[name = "DevotTaskNotifications"]
    struct Delegate;

    // SAFETY: NSObject implements the whole protocol.
    unsafe impl NSObjectProtocol for Delegate {}

    // SAFETY: the selector and signature match the protocol, and the
    // completion block is called exactly once before returning.
    unsafe impl UNUserNotificationCenterDelegate for Delegate {
        #[unsafe(method(userNotificationCenter:willPresentNotification:withCompletionHandler:))]
        fn present(
            &self,
            _center: &UNUserNotificationCenter,
            _notification: &UNNotification,
            complete: &DynBlock<dyn Fn(UNNotificationPresentationOptions)>,
        ) {
            complete.call((UNNotificationPresentationOptions::Banner
                | UNNotificationPresentationOptions::List
                | UNNotificationPresentationOptions::Sound,));
        }
    }
);

fn center() -> Option<Retained<UNUserNotificationCenter>> {
    // A command-line development binary may have no application bundle.
    NSBundle::mainBundle().bundleIdentifier()?;
    Some(UNUserNotificationCenter::currentNotificationCenter())
}

pub(crate) fn install() {
    // The center holds its foreground delegate weakly. Install on the main thread at launch.
    thread_local! { static DELEGATE: OnceCell<Retained<Delegate>> = const { OnceCell::new() }; }
    guarded("W_TASK_DELEGATE", || {
        let center = center()?;
        if center.delegate().is_none() {
            DELEGATE.with(|slot| {
                // SAFETY: a new NSObject subclass without instance variables.
                let delegate = slot.get_or_init(|| unsafe { msg_send![Delegate::class(), new] });
                center.setDelegate(Some(ProtocolObject::from_ref(&**delegate)));
            });
        }
        Some(())
    });
}

pub(crate) fn authorized() -> bool {
    guarded("W_TASK_SETTINGS", || {
        autoreleasepool(|_| {
            let (send, answer) = channel();
            let done = RcBlock::new(move |settings: NonNull<UNNotificationSettings>| {
                // SAFETY: the center keeps its non-null settings alive throughout this callback.
                let status = unsafe { settings.as_ref() }.authorizationStatus();
                let _ = send.send(status == UNAuthorizationStatus::Authorized);
            });
            center()?.getNotificationSettingsWithCompletionHandler(&done);
            answer.recv_timeout(WAIT).ok()
        })
    })
    .unwrap_or(false)
}

pub(crate) fn request() -> bool {
    let allowed = guarded("W_TASK_PERMISSION", || {
        autoreleasepool(|_| {
            let (send, answer) = channel();
            let done = RcBlock::new(move |granted: Bool, error: *mut NSError| {
                let _ = send.send(granted.as_bool() && error.is_null());
            });
            center()?.requestAuthorizationWithOptions_completionHandler(
                UNAuthorizationOptions::Alert | UNAuthorizationOptions::Sound,
                &done,
            );
            answer.recv_timeout(Duration::from_secs(120)).ok()
        })
    })
    .unwrap_or(false);
    if allowed {
        CHECK_ACCESS.notify_one();
    }
    allowed
}

fn components(
    calendar: &NSCalendar,
    [year, month, day, hour, minute]: [isize; 5],
) -> Retained<NSDateComponents> {
    let date = NSDateComponents::new();
    date.setCalendar(Some(calendar));
    date.setYear(year);
    date.setMonth(month);
    date.setDay(day);
    date.setHour(hour);
    date.setMinute(minute);
    date.setSecond(0);
    date
}

// A refresh that started before Privacy Mode was enabled must not restore
// previews after the setting has taken effect.
static QUEUE: std::sync::Mutex<()> = std::sync::Mutex::new(());

fn pending_ids(center: &UNUserNotificationCenter) -> Option<Vec<String>> {
    let (send, answer) = channel();
    let done = RcBlock::new(move |pending: NonNull<NSArray<UNNotificationRequest>>| {
        // SAFETY: the callback's immutable array remains valid until the block returns.
        let pending = unsafe { pending.as_ref() };
        let _ = send.send(pending.iter().map(|r| r.identifier().to_string()).collect());
    });
    center.getPendingNotificationRequestsWithCompletionHandler(&done);
    answer.recv_timeout(WAIT).ok()
}

pub(crate) fn remove_previews() {
    let _queue = crate::locks::lock(&QUEUE);
    if guarded("W_TASK_PRIVACY", || {
        autoreleasepool(|_| {
            let center = center()?;
            let ids: Vec<_> = pending_ids(&center)?
                .into_iter()
                .filter(|id| reminders::has_preview(id))
                .map(|id| NSString::from_str(&id))
                .collect();
            if !ids.is_empty() {
                center.removePendingNotificationRequestsWithIdentifiers(
                    &NSArray::from_retained_slice(&ids),
                );
            }
            let (send, answer) = channel();
            let done = RcBlock::new(move |delivered: NonNull<NSArray<UNNotification>>| {
                // SAFETY: the center owns the immutable array throughout this callback.
                let delivered = unsafe { delivered.as_ref() };
                let ids: Vec<_> = delivered
                    .iter()
                    .map(|n| n.request().identifier().to_string())
                    .filter(|id| reminders::has_preview(id))
                    .collect();
                let _ = send.send(ids);
            });
            center.getDeliveredNotificationsWithCompletionHandler(&done);
            let ids: Vec<_> = answer
                .recv_timeout(WAIT)
                .ok()?
                .iter()
                .map(|id| NSString::from_str(id))
                .collect();
            if !ids.is_empty() {
                center.removeDeliveredNotificationsWithIdentifiers(&NSArray::from_retained_slice(
                    &ids,
                ));
            }
            Some(())
        })
    })
    .is_none()
    {
        log::warn!("W_TASK_PRIVACY");
    }
}

pub(crate) fn refresh(
    notes: Vec<(String, String)>,
    settings: &crate::editor_settings::EditorSettingsStore,
) -> Option<Option<tokio::time::Instant>> {
    let _queue = crate::locks::lock(&QUEUE);
    let private = settings.reminder_privacy(cfg!(target_os = "ios")).1;
    guarded("W_TASK_QUEUE", || {
        autoreleasepool(|_| {
            let center = center()?;
            let pending = pending_ids(&center)?;
            // SAFETY: an immutable Foundation constant, available on both supported OS versions.
            let calendar =
                NSCalendar::calendarWithIdentifier(unsafe { NSCalendarIdentifierGregorian })?;
            let (stale, add, refill) = reminders::plan(notes, pending, private, |when| {
                let date = components(&calendar, when);
                date.isValidDate() && date.date().is_some_and(|d| d.timeIntervalSinceNow() > 0.)
            });
            if !stale.is_empty() {
                let ids: Vec<_> = stale.iter().map(|id| NSString::from_str(id)).collect();
                center.removePendingNotificationRequestsWithIdentifiers(
                    &NSArray::from_retained_slice(&ids),
                );
            }
            let (send, answer) = channel();
            let done = RcBlock::new(move |error: *mut NSError| {
                let _ = send.send(error.is_null());
            });
            for task in &add {
                let content = UNMutableNotificationContent::new();
                content.setTitle(&NSString::from_str(strings::native().task_due));
                if !task.text.is_empty() {
                    content.setBody(&NSString::from_str(&task.text));
                }
                content.setSound(Some(&UNNotificationSound::defaultSound()));
                let trigger =
                    UNCalendarNotificationTrigger::triggerWithDateMatchingComponents_repeats(
                        &components(&calendar, task.when),
                        false,
                    );
                let request = UNNotificationRequest::requestWithIdentifier_content_trigger(
                    &NSString::from_str(&task.id),
                    &content,
                    Some(&trigger),
                );
                center.addNotificationRequest_withCompletionHandler(&request, Some(&done));
            }
            if !add.iter().all(|_| answer.recv_timeout(WAIT) == Ok(true)) {
                return None;
            }
            Some(refill.and_then(|when| {
                let seconds = components(&calendar, when).date()?.timeIntervalSinceNow();
                Some(tokio::time::Instant::now() + Duration::from_secs_f64(seconds.max(1.)))
            }))
        })
    })
}
