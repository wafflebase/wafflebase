//! The native half of the share token: the Keychain item and the call into
//! the page. Security through `security-framework-sys` (which native-tls
//! already links), WebKit through the Objective-C bindings wry builds on
//! iOS. `share_token.rs` decides when to call what.
//!
//! The items are generic passwords in the App Group's access group, so the
//! extension, signed into the same group, reads what the app writes.

use std::ffi::c_void;
use std::sync::Mutex;

use block2::RcBlock;
use core_foundation::base::{CFType, TCFType};
use core_foundation::boolean::CFBoolean;
use core_foundation::data::CFData;
use core_foundation::dictionary::CFDictionary;
use core_foundation::string::{CFString, CFStringRef};
use core_foundation_sys::base::CFTypeRef;
use objc2::runtime::AnyObject;
use objc2::{msg_send, MainThreadMarker};
use objc2_foundation::{ns_string, NSDictionary, NSError, NSString};
use objc2_web_kit::WKContentWorld;
use security_framework_sys::access_control::{
    kSecAttrAccessibleAfterFirstUnlock, kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly,
};
use security_framework_sys::base::{errSecDuplicateItem, errSecItemNotFound, errSecSuccess};
use security_framework_sys::item::{
    kSecAttrAccessGroup, kSecAttrAccount, kSecAttrService, kSecClass, kSecClassGenericPassword,
    kSecReturnData, kSecValueData,
};
use security_framework_sys::keychain_item::{
    SecItemAdd, SecItemCopyMatching, SecItemDelete, SecItemUpdate,
};

use super::{ACCESS_GROUP, MINT_SCRIPT, SERVICE};

#[link(name = "Security", kind = "framework")]
extern "C" {
    /// The attribute key; `security-framework-sys` has only its values.
    static kSecAttrAccessible: CFStringRef;
}

/// When an item can be read (`kSecAttrAccessible`).
#[derive(Clone, Copy)]
pub(super) enum Accessible {
    /// The token: the extension may run while the phone is locked, after
    /// it was unlocked once since boot.
    AfterFirstUnlock,
    /// The device id: the same, but never restored onto another device,
    /// whose own tokens it would then revoke.
    AfterFirstUnlockThisDeviceOnly,
}

/// What the page answered `MINT_SCRIPT`.
pub(super) enum Answer {
    /// The grant, as JSON.
    Grant(String),
    /// `null`: the global is missing (signed out, or not set up yet) or
    /// minting failed.
    Absent,
    /// The call threw, or the page went away while it ran.
    Failed(String),
}

type Status = i32;

fn key(constant: CFStringRef) -> CFString {
    // SAFETY: a constant Security exports, valid for the process's lifetime.
    unsafe { CFString::wrap_under_get_rule(constant) }
}

/// One attribute: a `kSec*` key constant and its value.
fn attr(constant: CFStringRef, value: impl TCFType) -> (CFString, CFType) {
    (key(constant), value.into_CFType())
}

/// The attributes that name `account`'s item.
fn query(account: &str) -> Vec<(CFString, CFType)> {
    // SAFETY (all): constants Security exports.
    unsafe {
        vec![
            attr(kSecClass, key(kSecClassGenericPassword)),
            attr(kSecAttrService, CFString::new(SERVICE)),
            attr(kSecAttrAccount, CFString::new(account)),
            attr(kSecAttrAccessGroup, CFString::new(ACCESS_GROUP)),
        ]
    }
}

fn status(code: Status) -> Result<(), Status> {
    if code == errSecSuccess {
        Ok(())
    } else {
        Err(code)
    }
}

/// `account`'s data, or `None` when there is no such item.
pub(super) fn read(account: &str) -> Result<Option<Vec<u8>>, Status> {
    let mut pairs = query(account);
    pairs.push(attr(unsafe { kSecReturnData }, CFBoolean::true_value()));
    let params = CFDictionary::from_CFType_pairs(&pairs);
    let mut result: CFTypeRef = std::ptr::null();
    // SAFETY: a valid query; on success `result` is a +1 reference.
    let code = unsafe { SecItemCopyMatching(params.as_concrete_TypeRef(), &mut result) };
    if code == errSecItemNotFound {
        return Ok(None);
    }
    status(code)?;
    if result.is_null() {
        return Ok(Some(Vec::new()));
    }
    // SAFETY: a +1 reference, released when `value` drops.
    let value = unsafe { CFType::wrap_under_create_rule(result) };
    Ok(Some(
        value
            .downcast_into::<CFData>()
            .map(|data| data.bytes().to_vec())
            .unwrap_or_default(),
    ))
}

/// Create or replace `account`'s item with `data`.
pub(super) fn write(account: &str, data: &[u8], accessible: Accessible) -> Result<(), Status> {
    // SAFETY (both): constants Security exports.
    let accessible = key(unsafe {
        match accessible {
            Accessible::AfterFirstUnlock => kSecAttrAccessibleAfterFirstUnlock,
            Accessible::AfterFirstUnlockThisDeviceOnly => {
                kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
            }
        }
    });
    let update = [
        attr(unsafe { kSecValueData }, CFData::from_buffer(data)),
        attr(unsafe { kSecAttrAccessible }, accessible),
    ];
    let mut pairs = query(account);
    pairs.extend(update.iter().cloned());
    let add = CFDictionary::from_CFType_pairs(&pairs);
    // SAFETY: valid attributes; no result is asked for.
    let code = unsafe { SecItemAdd(add.as_concrete_TypeRef(), std::ptr::null_mut()) };
    if code != errSecDuplicateItem {
        return status(code);
    }
    let params = CFDictionary::from_CFType_pairs(&query(account));
    let update = CFDictionary::from_CFType_pairs(&update);
    // SAFETY: a valid query and attributes.
    status(unsafe { SecItemUpdate(params.as_concrete_TypeRef(), update.as_concrete_TypeRef()) })
}

/// Delete `account`'s item; false when there was none.
pub(super) fn delete(account: &str) -> Result<bool, Status> {
    let params = CFDictionary::from_CFType_pairs(&query(account));
    // SAFETY: a valid query.
    match unsafe { SecItemDelete(params.as_concrete_TypeRef()) } {
        code if code == errSecItemNotFound => Ok(false),
        code => status(code).map(|()| true),
    }
}

/// Run `MINT_SCRIPT` with `deviceId` in the page world of `webview`, the
/// window's WKWebView, and hand its answer to `done`. Main thread only (from
/// `with_webview`); `done` runs there too, once.
pub(super) fn call_mint(
    webview: *mut c_void,
    device_id: &str,
    done: Box<dyn FnOnce(Answer) + Send>,
) {
    let Some(mtm) = MainThreadMarker::new() else {
        done(Answer::Failed("not on the main thread".into()));
        return;
    };
    // SAFETY: on iOS `inner` is the window's live WKWebView.
    let Some(webview) = (unsafe { webview.cast::<AnyObject>().as_ref() }) else {
        done(Answer::Failed("no webview".into()));
        return;
    };
    let device_id = NSString::from_str(device_id);
    let arguments: objc2::rc::Retained<NSDictionary<NSString, AnyObject>> =
        NSDictionary::from_slices(&[ns_string!("deviceId")], &[device_id.as_ref()]);
    // SAFETY: a class method on the main thread.
    let world = unsafe { WKContentWorld::pageWorld(mtm) };
    let done = Mutex::new(Some(done));
    let handler = RcBlock::new(move |result: *mut AnyObject, error: *mut NSError| {
        let Some(done) = done.lock().unwrap_or_else(|e| e.into_inner()).take() else {
            return;
        };
        // SAFETY: WebKit passes a valid object or nil for each.
        let (result, error) = unsafe { (result.as_ref(), error.as_ref()) };
        done(match (error, result) {
            (Some(error), _) => Answer::Failed(error.localizedDescription().to_string()),
            (None, Some(result)) => match result.downcast_ref::<NSString>() {
                Some(json) => Answer::Grant(json.to_string()),
                // `NSNull` for a `null` answer.
                None => Answer::Absent,
            },
            (None, None) => Answer::Absent,
        });
    });
    // SAFETY: WKWebView's `callAsyncJavaScript:arguments:inFrame:
    // inContentWorld:completionHandler:` (iOS 14+), with a nil frame (the
    // main frame) and a block of the `(id, NSError *)` type it calls.
    unsafe {
        let _: () = msg_send![
            webview,
            callAsyncJavaScript: ns_string!(MINT_SCRIPT),
            arguments: &*arguments,
            inFrame: std::ptr::null::<AnyObject>(),
            inContentWorld: &*world,
            completionHandler: &*handler,
        ];
    }
}
