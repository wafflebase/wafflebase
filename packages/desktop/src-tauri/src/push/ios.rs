//! The native half of push: UIKit and UserNotifications through the
//! Objective-C bindings tao and wry already build on iOS. It only reports
//! what happens (`Event`) to the sink `install` is given; `push.rs` decides
//! what to do with it.
//!
//! Why not a plugin: APNs reports the device token through
//! `UIApplicationDelegate` methods, and the app delegate is tao's class, so
//! every Tauri push plugin adds those methods to it at runtime, exactly as
//! here. What a plugin adds on top is a Swift package and a JavaScript event
//! API, which the deployment's pages could not call anyway (they get no IPC,
//! see `capabilities/local.json`). The published ones are young single-author
//! crates; this is a hundred lines on bindings the app already links.

use std::sync::OnceLock;

use block2::{DynBlock, RcBlock};
use objc2::rc::Retained;
use objc2::runtime::{
    AnyClass, AnyObject, Bool, Imp, NSObject, NSObjectProtocol, ProtocolObject, Sel,
};
use objc2::{define_class, msg_send, sel, MainThreadMarker, MainThreadOnly};
use objc2_foundation::{ns_string, NSData, NSError, NSString};
use objc2_ui_kit::UIApplication;
use objc2_user_notifications::{
    UNAuthorizationOptions, UNNotification, UNNotificationDefaultActionIdentifier,
    UNNotificationPresentationOptions, UNNotificationResponse, UNUserNotificationCenter,
    UNUserNotificationCenterDelegate,
};

use super::native::Event;
use crate::dlog;

type Sink = Box<dyn Fn(Event) + Send + Sync>;

static SINK: OnceLock<Sink> = OnceLock::new();

fn emit(event: Event) {
    if let Some(sink) = SINK.get() {
        sink(event);
    }
}

define_class!(
    // SAFETY: NSObject has no subclassing requirements, and this class
    // implements no `Drop`.
    #[unsafe(super(NSObject))]
    #[thread_kind = MainThreadOnly]
    #[name = "WafflebaseNotificationDelegate"]
    struct NotificationDelegate;

    unsafe impl NSObjectProtocol for NotificationDelegate {}

    unsafe impl UNUserNotificationCenterDelegate for NotificationDelegate {
        /// A notification that arrives while the app is in front is shown
        /// as a banner too; iOS would otherwise drop it silently.
        #[unsafe(method(userNotificationCenter:willPresentNotification:withCompletionHandler:))]
        fn will_present(
            &self,
            _center: &UNUserNotificationCenter,
            _notification: &UNNotification,
            completion_handler: &DynBlock<dyn Fn(UNNotificationPresentationOptions)>,
        ) {
            completion_handler.call((UNNotificationPresentationOptions::Banner
                | UNNotificationPresentationOptions::List
                | UNNotificationPresentationOptions::Sound,));
        }

        /// The user opened a notification (not dismissed it or picked an
        /// action; the app registers no categories, so it has none).
        #[unsafe(method(userNotificationCenter:didReceiveNotificationResponse:withCompletionHandler:))]
        fn did_receive(
            &self,
            _center: &UNUserNotificationCenter,
            response: &UNNotificationResponse,
            completion_handler: &DynBlock<dyn Fn()>,
        ) {
            // SAFETY: a constant UserNotifications exports.
            let default_action = unsafe { UNNotificationDefaultActionIdentifier };
            if response.actionIdentifier().isEqualToString(default_action) {
                let user_info = response.notification().request().content().userInfo();
                let path = user_info
                    .objectForKey(ns_string!("path"))
                    .and_then(|value| value.downcast_ref::<NSString>().map(NSString::to_string));
                emit(Event::Tapped(path));
            }
            completion_handler.call(());
        }
    }
);

impl NotificationDelegate {
    fn new(mtm: MainThreadMarker) -> Retained<Self> {
        let this = Self::alloc(mtm).set_ivars(());
        // SAFETY: NSObject's designated initializer.
        unsafe { msg_send![super(this), init] }
    }
}

extern "C-unwind" fn did_register(_this: &AnyObject, _cmd: Sel, _app: &AnyObject, token: &NSData) {
    emit(Event::Token(token.to_vec()));
}

extern "C-unwind" fn did_fail(_this: &AnyObject, _cmd: Sel, _app: &AnyObject, error: &NSError) {
    emit(Event::RegistrationFailed(
        error.localizedDescription().to_string(),
    ));
}

/// Adds `imp` as `sel` (`-(void)application:(id)app <sel-arg>:(id)arg`) to
/// `class`. False when the class already has the method.
fn add_app_delegate_method(class: &AnyClass, sel: Sel, imp: Imp) -> bool {
    // SAFETY: `imp` has the signature the `v@:@@` encoding describes, and
    // adding a method to a registered class is allowed at any time.
    unsafe {
        objc2::ffi::class_addMethod(
            class as *const AnyClass as *mut AnyClass,
            sel,
            imp,
            c"v@:@@".as_ptr(),
        )
        .as_bool()
    }
}

/// Set the notification center's delegate and teach the app delegate the
/// APNs registration callbacks. Main thread, once, before launch finishes.
pub(super) fn install(sink: Sink) {
    let Some(mtm) = MainThreadMarker::new() else {
        dlog!("push: not set up off the main thread");
        return;
    };
    if SINK.set(sink).is_err() {
        return;
    }

    let delegate = NotificationDelegate::new(mtm);
    UNUserNotificationCenter::currentNotificationCenter()
        .setDelegate(Some(ProtocolObject::from_ref(&*delegate)));
    // The center holds its delegate weakly; this one lives as long as the app.
    std::mem::forget(delegate);

    // SAFETY: the delegate is UIKit's for the app's lifetime; only its class
    // is read here.
    let Some(app_delegate) = (unsafe { UIApplication::sharedApplication(mtm).delegate() }) else {
        dlog!("push: no app delegate; APNs tokens cannot arrive");
        return;
    };
    let object: &AnyObject = (*app_delegate).as_ref();
    let class = object.class();
    // SAFETY (both transmutes): the function pointers differ only in their
    // argument types, which the Objective-C runtime passes as described by
    // the `v@:@@` encoding.
    let methods: [(Sel, Imp); 2] = unsafe {
        [
            (
                sel!(application:didRegisterForRemoteNotificationsWithDeviceToken:),
                std::mem::transmute::<
                    extern "C-unwind" fn(&AnyObject, Sel, &AnyObject, &NSData),
                    Imp,
                >(did_register),
            ),
            (
                sel!(application:didFailToRegisterForRemoteNotificationsWithError:),
                std::mem::transmute::<
                    extern "C-unwind" fn(&AnyObject, Sel, &AnyObject, &NSError),
                    Imp,
                >(did_fail),
            ),
        ]
    };
    for (sel, imp) in methods {
        if !add_app_delegate_method(class, sel, imp) {
            // tao does not implement them; if a later version does, its
            // implementation wins and tokens stop arriving here.
            dlog!(
                "push: the app delegate already has {}",
                sel.name().to_string_lossy()
            );
        }
    }
}

/// Ask for permission to show alerts and play sounds. Shows the system
/// prompt the first time only; afterwards it answers at once.
pub(super) fn request_authorization() {
    let handler = RcBlock::new(|granted: Bool, _error: *mut NSError| {
        emit(Event::Authorized(granted.as_bool()));
    });
    UNUserNotificationCenter::currentNotificationCenter()
        .requestAuthorizationWithOptions_completionHandler(
            UNAuthorizationOptions::Alert | UNAuthorizationOptions::Sound,
            &handler,
        );
}

/// Ask APNs for this device's token (`did_register` or `did_fail` answer).
pub(super) fn register_for_remote_notifications() {
    if let Some(mtm) = MainThreadMarker::new() {
        UIApplication::sharedApplication(mtm).registerForRemoteNotifications();
    }
}
