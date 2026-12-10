//! Push notifications on iOS (APNs): the permission prompt, the device
//! token's hand-off to the frontend, and opening the page a tapped
//! notification names. The server sends the pushes; the shell only gets the
//! device a token and routes the tap.
//!
//! - **Permission** is asked once the user is signed in, not at launch: a
//!   few seconds after a frontend page finishes loading in the main window,
//!   if the window is still on the frontend and not on `/login`. The
//!   frontend routes on the client, so the window's URL is read then rather
//!   than taken from the page load. iOS shows the prompt once; on later runs
//!   the same request answers at once without UI, and a yes registers with
//!   APNs again, as Apple asks apps to do on every launch.
//! - **The token** goes to the main window's page only while it is on the
//!   chosen server's frontend origin, when it arrives and again after every
//!   frontend page load, as `window.__WAFFLEBASE_APNS__` plus a
//!   `wafflebase:apns-token` event (`token_script`). The frontend posts it to
//!   the server it is signed in to; the shell never talks to the server.
//! - **Only a server that can push gets it** (`hands_token_to`). Pushing to
//!   this app takes the APNs key of the team that ships it, so the official
//!   server (plus whatever `WAFFLEBASE_PUSH_ORIGINS` names at build time) is
//!   the only one a token is any use to. Every other server would only learn
//!   it, and a token is all the backend asks for to (re)register a device:
//!   a hostile server the user once picked could replay it under its own
//!   account on the official one and have its notifications shown on this
//!   phone. Debug builds hand it to any server, for local development. On
//!   other servers the app does not ask for notification permission either.
//! - **A tap** opens `<frontend origin><path>` from the payload's `path`
//!   (`tap_target`), in the main window once it shows the frontend: at once
//!   when it does, otherwise after the next frontend page load. That covers a
//!   cold start, where the tap arrives before the server has answered.
//!
//! The native half is `ios.rs`. The pure rules below are compiled for host
//! tests too.

#[cfg(target_os = "ios")]
mod ios;

use url::Url;

/// `<frontend origin><path>` for a tapped notification's `path`, or the
/// frontend's root when `path` is absent, not a path on this origin
/// (`//host`), or resolves to another origin anyway (`/\host`, which a URL
/// parser reads as `//host`).
pub(crate) fn tap_target(frontend: &Url, path: Option<&str>) -> Url {
    let root = frontend.join("/").expect("an origin joins a path");
    let Some(path) = path.filter(|p| p.starts_with('/') && !p.starts_with("//")) else {
        return root;
    };
    match root.join(path) {
        Ok(target) if target.origin() == root.origin() => target,
        _ => root,
    }
}

/// The servers a release build hands the device token to, besides the
/// official one: a comma-separated list of origins set when the app is
/// built (`WAFFLEBASE_PUSH_ORIGINS=https://staging.example.com cargo ...`),
/// for a build signed by a team whose APNs key another server holds.
#[cfg(target_os = "ios")]
const EXTRA_PUSH_ORIGINS: Option<&str> = option_env!("WAFFLEBASE_PUSH_ORIGINS");

/// Whether the device token may go to the page of `frontend` (see the
/// module docs): the official server, an origin in `extra`, or, in a debug
/// build (`any`), every server.
pub(crate) fn token_allowed_for(frontend: &Url, extra: Option<&str>, any: bool) -> bool {
    if any || frontend.origin() == crate::server::official_server().origin() {
        return true;
    }
    extra
        .into_iter()
        .flat_map(|list| list.split(','))
        .any(|origin| {
            crate::server::parse_server_origin(origin.trim())
                .is_ok_and(|allowed| allowed.origin() == frontend.origin())
        })
}

/// `token_allowed_for` with this build's settings.
#[cfg(target_os = "ios")]
pub(crate) fn hands_token_to(frontend: &Url) -> bool {
    token_allowed_for(frontend, EXTRA_PUSH_ORIGINS, cfg!(debug_assertions))
}

/// Whether the main window's page looks signed in, so asking for
/// notification permission makes sense: anything on the frontend but its
/// sign-in page.
pub(crate) fn may_ask_on(url: &Url, frontend: &Url) -> bool {
    url.origin() == frontend.origin()
        && url.path() != "/login"
        && !url.path().starts_with("/login/")
}

/// The script that hands the device token to the frontend (the contract in
/// the module docs). `token` is lowercase hex; both values are JSON-encoded
/// into the script, never spliced in raw.
pub(crate) fn token_script(token: &str, environment: &str) -> String {
    let detail = serde_json::json!({ "token": token, "environment": environment });
    format!(
        "(function () {{ var d = {detail}; \
         window.__WAFFLEBASE_APNS__ = {{ token: d.token, environment: d.environment }}; \
         window.dispatchEvent(new CustomEvent('wafflebase:apns-token', \
         {{ detail: {{ token: d.token, environment: d.environment }} }})); }})();"
    )
}

/// The APNs environment this build's tokens belong to, which the server
/// needs to pick `api.sandbox.push.apple.com` or `api.push.apple.com`. It is
/// the signing profile's `aps-environment`, not the build configuration: a
/// release build installed from Xcode or `tauri ios build` is signed for
/// development and gets sandbox tokens. `profile` is the bundle's
/// `embedded.mobileprovision`, which every development and ad hoc build
/// carries and an App Store or TestFlight build does not.
pub(crate) fn aps_environment(profile: Option<&str>, simulator: bool) -> &'static str {
    match profile {
        Some(profile) => match plist_string(profile, "aps-environment") {
            Some("production") => "production",
            // "development", or no push entitlement (registration fails).
            _ => "sandbox",
        },
        // The simulator registers with the sandbox and carries no profile.
        None if simulator => "sandbox",
        None => "production",
    }
}

/// The `<string>` value right after `<key>{key}</key>` in a plist's XML,
/// which a provisioning profile embeds in plain text inside its signature.
fn plist_string<'a>(plist: &'a str, key: &str) -> Option<&'a str> {
    let after_key = &plist[plist.find(&format!("<key>{key}</key>"))? + key.len() + 11..];
    let value = after_key.trim_start().strip_prefix("<string>")?;
    Some(&value[..value.find("</string>")?])
}

#[cfg(target_os = "ios")]
pub(crate) use native::{frontend_loaded, install};

/// The Tauri half: state, and what to do with what `ios.rs` reports.
#[cfg(target_os = "ios")]
mod native {
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::sync::Mutex;
    use std::time::Duration;

    use tauri::{AppHandle, Manager, Runtime, WebviewWindow};
    use url::Url;

    use super::{aps_environment, hands_token_to, ios, may_ask_on, tap_target, token_script};
    use crate::{dlog, log_url, AppState, MAIN_WINDOW};

    /// How long after a frontend page load the window is checked for a
    /// signed-in page, and how often: the frontend redirects a signed-in
    /// user off `/login` once its session check answers.
    const ASK_POLL: Duration = Duration::from_secs(2);
    const ASK_POLLS: u32 = 10;

    /// What the native side reports, from any thread.
    pub(super) enum Event {
        Authorized(bool),
        Token(Vec<u8>),
        RegistrationFailed(String),
        /// The `path` of a tapped notification's payload, if it is a string.
        Tapped(Option<String>),
    }

    struct Push {
        environment: &'static str,
        /// `token_script` for the current token, once APNs has sent one.
        script: Mutex<Option<String>>,
        /// A tap waiting for the main window to show the frontend.
        pending_tap: Mutex<Option<Option<String>>>,
        /// Whether permission was requested this run.
        asked: AtomicBool,
    }

    /// Set up push for the app's lifetime. Call from `setup`, which runs on
    /// the main thread inside `application:didFinishLaunchingWithOptions:`
    /// (the app declares no scene manifest): the notification center's
    /// delegate has to be in place before launch finishes, or the tap that
    /// launched the app is never delivered.
    pub fn install<R: Runtime>(app: &AppHandle<R>) {
        let profile = std::env::current_exe()
            .ok()
            .and_then(|exe| std::fs::read(exe.with_file_name("embedded.mobileprovision")).ok())
            .map(|bytes| String::from_utf8_lossy(&bytes).into_owned());
        let environment = aps_environment(profile.as_deref(), cfg!(target_abi = "sim"));
        dlog!("push: APNs environment {environment}");
        app.manage(Push {
            environment,
            script: Mutex::new(None),
            pending_tap: Mutex::new(None),
            asked: AtomicBool::new(false),
        });
        let handle = app.clone();
        ios::install(Box::new(move |event| on_event(&handle, event)));
    }

    /// The main window finished loading a page of the chosen server's
    /// frontend (`frontend`).
    pub fn frontend_loaded<R: Runtime>(window: &WebviewWindow<R>, frontend: &Url) {
        let Some(push) = window.try_state::<Push>() else {
            return;
        };
        let tap = push
            .pending_tap
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .take();
        if let Some(path) = tap {
            // The token follows on the load this starts.
            open_tap(window, frontend, path.as_deref());
            return;
        }
        if !hands_token_to(frontend) {
            return;
        }
        if let Some(script) = push
            .script
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .as_deref()
        {
            let _ = window.eval(script);
        }
        if !push.asked.load(Ordering::SeqCst) {
            ask_once_signed_in(window.clone());
        }
    }

    fn open_tap<R: Runtime>(window: &WebviewWindow<R>, frontend: &Url, path: Option<&str>) {
        let target = tap_target(frontend, path);
        dlog!("push: opening {}", log_url(&target));
        // Off the caller: page-load and delegate callbacks run on the main
        // thread, which the navigation waits on.
        let window = window.clone();
        tauri::async_runtime::spawn(async move {
            let _ = window.navigate(target);
        });
    }

    /// Ask for permission once the main window shows a signed-in page,
    /// polling its URL for a while after a frontend page load.
    fn ask_once_signed_in<R: Runtime>(window: WebviewWindow<R>) {
        tauri::async_runtime::spawn(async move {
            for _ in 0..ASK_POLLS {
                tokio::time::sleep(ASK_POLL).await;
                let push = window.state::<Push>();
                if push.asked.load(Ordering::SeqCst) {
                    return;
                }
                let Some(frontend) = window.state::<AppState>().frontend() else {
                    return;
                };
                let Ok(url) = window.url() else {
                    return;
                };
                if url.origin() != frontend.origin() {
                    return;
                }
                if may_ask_on(&url, &frontend) {
                    if !push.asked.swap(true, Ordering::SeqCst) {
                        dlog!("push: asking for notification permission");
                        let _ = window.run_on_main_thread(ios::request_authorization);
                    }
                    return;
                }
            }
        });
    }

    fn on_event<R: Runtime>(app: &AppHandle<R>, event: Event) {
        let push = app.state::<Push>();
        match event {
            Event::Authorized(false) => dlog!("push: notifications not allowed"),
            Event::Authorized(true) => {
                dlog!("push: notifications allowed; registering with APNs");
                let _ = app.run_on_main_thread(ios::register_for_remote_notifications);
            }
            Event::RegistrationFailed(reason) => dlog!("push: APNs registration failed: {reason}"),
            Event::Token(bytes) => {
                dlog!("push: APNs token received");
                let script = token_script(&hex::encode(bytes), push.environment);
                *push.script.lock().unwrap_or_else(|e| e.into_inner()) = Some(script.clone());
                with_main_on_frontend(app, move |window, frontend| {
                    if hands_token_to(&frontend) {
                        let _ = window.eval(&script);
                    }
                });
            }
            Event::Tapped(path) => {
                dlog!("push: notification tapped");
                *push.pending_tap.lock().unwrap_or_else(|e| e.into_inner()) = Some(path);
                // Otherwise `frontend_loaded` opens it.
                with_main_on_frontend(app, |window, frontend| {
                    let tap = window
                        .state::<Push>()
                        .pending_tap
                        .lock()
                        .unwrap_or_else(|e| e.into_inner())
                        .take();
                    if let Some(path) = tap {
                        open_tap(&window, &frontend, path.as_deref());
                    }
                });
            }
        }
    }

    /// Run `f` with the main window, off the calling thread, if that window
    /// is on the chosen server's frontend origin now.
    fn with_main_on_frontend<R: Runtime>(
        app: &AppHandle<R>,
        f: impl FnOnce(WebviewWindow<R>, Url) + Send + 'static,
    ) {
        let app = app.clone();
        tauri::async_runtime::spawn(async move {
            let Some(window) = app.get_webview_window(MAIN_WINDOW) else {
                return;
            };
            let Some(frontend) = app.state::<AppState>().frontend() else {
                return;
            };
            if window
                .url()
                .is_ok_and(|url| url.origin() == frontend.origin())
            {
                f(window, frontend);
            }
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn u(s: &str) -> Url {
        Url::parse(s).unwrap()
    }

    #[test]
    fn a_tap_opens_its_path_on_the_frontend() {
        let frontend = u("https://sheets.example.com");
        assert_eq!(
            tap_target(&frontend, Some("/s/abc?tab=2#c1")).as_str(),
            "https://sheets.example.com/s/abc?tab=2#c1"
        );
        let local = u("http://localhost:5173");
        assert_eq!(
            tap_target(&local, Some("/d/xyz")).as_str(),
            "http://localhost:5173/d/xyz"
        );
    }

    #[test]
    fn a_tap_without_a_same_origin_path_opens_the_root() {
        let frontend = u("https://sheets.example.com");
        for path in [
            None,
            Some(""),
            Some("s/abc"),
            Some("//evil.example/x"),
            Some("/\\evil.example/x"),
            Some("/\t/evil.example/x"),
            Some("https://evil.example/x"),
            Some("javascript:alert(1)"),
        ] {
            assert_eq!(
                tap_target(&frontend, path).as_str(),
                "https://sheets.example.com/",
                "{path:?}"
            );
        }
    }

    #[test]
    fn the_token_goes_only_to_a_server_that_can_push() {
        let official = u("https://wafflebase.io/");
        let other = u("https://sheets.example.com");
        assert!(token_allowed_for(&official, None, false));
        assert!(!token_allowed_for(&other, None, false));
        assert!(!token_allowed_for(&u("http://wafflebase.io"), None, false));
        assert!(!token_allowed_for(
            &u("https://evil.wafflebase.io"),
            None,
            false
        ));
        let extra = Some(" https://staging.example.com , http://localhost:5173");
        assert!(token_allowed_for(
            &u("https://staging.example.com"),
            extra,
            false
        ));
        assert!(token_allowed_for(&u("http://localhost:5173"), extra, false));
        assert!(!token_allowed_for(&other, extra, false));
        assert!(!token_allowed_for(&other, Some("not a url,"), false));
        // A debug build hands it to any server, for local development.
        assert!(token_allowed_for(&other, None, true));
    }

    #[test]
    fn permission_is_asked_on_a_signed_in_page_only() {
        let frontend = u("https://sheets.example.com");
        assert!(may_ask_on(&u("https://sheets.example.com/"), &frontend));
        assert!(may_ask_on(&u("https://sheets.example.com/w/1"), &frontend));
        assert!(!may_ask_on(
            &u("https://sheets.example.com/login"),
            &frontend
        ));
        assert!(!may_ask_on(
            &u("https://sheets.example.com/login?returnTo=%2Fs%2F1"),
            &frontend
        ));
        assert!(!may_ask_on(&u("tauri://localhost/signin.html"), &frontend));
        assert!(!may_ask_on(&u("https://other.example/w/1"), &frontend));
    }

    #[test]
    fn the_token_script_sets_the_global_and_fires_the_event() {
        let script = token_script("0a1b", "sandbox");
        assert!(
            script.contains(r#"var d = {"environment":"sandbox","token":"0a1b"};"#),
            "{script}"
        );
        assert!(script.contains("window.__WAFFLEBASE_APNS__ = "), "{script}");
        assert!(
            script.contains("new CustomEvent('wafflebase:apns-token'"),
            "{script}"
        );
        // A value can never break out of its string.
        let hostile = token_script("\"});alert(1);//", "sandbox");
        assert!(
            hostile.contains(r#""token":"\"});alert(1);//""#),
            "{hostile}"
        );
    }

    #[test]
    fn the_environment_follows_the_signing_profile() {
        let profile = |aps: &str| {
            format!(
                "\u{0}junk<plist><dict><key>Entitlements</key><dict>\
                 <key>aps-environment</key>\n\t\t<string>{aps}</string>\
                 </dict></dict></plist>junk"
            )
        };
        assert_eq!(
            aps_environment(Some(&profile("development")), false),
            "sandbox"
        );
        assert_eq!(
            aps_environment(Some(&profile("production")), false),
            "production"
        );
        // A profile without the entitlement: registration fails anyway.
        assert_eq!(aps_environment(Some("<plist></plist>"), false), "sandbox");
        // App Store and TestFlight builds carry no profile.
        assert_eq!(aps_environment(None, false), "production");
        assert_eq!(aps_environment(None, true), "sandbox");
    }

    /// Without the entitlement APNs refuses to register the app. It says
    /// `development` in the project; an App Store export re-signs it as
    /// `production` from the distribution profile. `project.yml` keeps its
    /// own copy, which XcodeGen writes over the file on a regeneration.
    #[test]
    fn the_ios_app_is_entitled_to_push() {
        let entitlement = "<key>aps-environment</key>\n\t<string>development</string>";
        // A Windows checkout gives these files CRLF line endings.
        let entitlements =
            include_str!("../gen/apple/wafflebase-desktop_iOS/wafflebase-desktop_iOS.entitlements")
                .replace("\r\n", "\n");
        assert!(entitlements.contains(entitlement), "{entitlements}");
        assert!(include_str!("../gen/apple/project.yml")
            .replace("\r\n", "\n")
            .contains("properties:\n        aps-environment: development"));
    }

    /// The notification center's delegate is set in `setup`, which runs
    /// inside `didFinishLaunchingWithOptions:` only while the app has no
    /// scene manifest (with one, tao defers it to the first scene). Set any
    /// later, the tap that launched the app is never delivered.
    #[test]
    fn the_ios_app_launches_without_scenes() {
        let plist = include_str!("../gen/apple/wafflebase-desktop_iOS/Info.plist");
        assert!(!plist.contains("UIApplicationSceneManifest"));
        assert!(!include_str!("../gen/apple/project.yml").contains("UIApplicationSceneManifest"));
    }
}
