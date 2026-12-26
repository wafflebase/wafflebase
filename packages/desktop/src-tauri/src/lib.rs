//! Wafflebase desktop shell: a Tauri 2 window onto a team's own Wafflebase
//! deployment. See `docs/design/desktop-app.md`.
//!
//! The deployment's frontend is loaded from its own origin and gets no IPC
//! (capabilities grant commands only to the bundled pages in `../src`).
//! Everything the desktop does for it is driven from the navigation,
//! new-window and download hooks below.
//!
//! The same crate builds the iOS app (`cfg(mobile)`, which `tauri-build`
//! sets for Android and iOS targets). What only a desktop has is compiled out
//! there: the app menu, the updater and its dialogs, single-instance, saved
//! window geometry and extra windows (a phone shows one webview, so a
//! `window.open` loads in it instead). Every other rule, the navigation
//! policy, the reachability probe and the bundled pages, is shared. The
//! server picker, which the desktop reaches from the menu, is reached on iOS
//! from a **Change server…** on the unreachable-server page, on a failed
//! sign-in, and in the frontend's account menu (shown for the marker's
//! `platform: "ios"`).

#[cfg(desktop)]
mod close_guard;
mod connection;
mod login;
mod mobile_signin;
mod navigation;
#[cfg(any(target_os = "ios", test))]
mod push;
mod server;
#[cfg(any(target_os = "ios", test))]
mod share_token;
mod signin;
#[cfg(desktop)]
mod tabs;
#[cfg(desktop)]
mod update;
#[cfg(desktop)]
mod zoom;

#[cfg(desktop)]
use std::sync::atomic::AtomicU32;
#[cfg(any(desktop, debug_assertions))]
use std::sync::atomic::Ordering;
use std::sync::RwLock;

use serde::Serialize;
#[cfg(desktop)]
use tauri::menu::{Menu, MenuEvent, MenuItem, MenuItemKind, PredefinedMenuItem, Submenu};
use tauri::webview::{DownloadEvent, NewWindowResponse, PageLoadEvent};
use tauri::{
    AppHandle, Manager, Runtime, Webview, WebviewUrl, WebviewWindow, WebviewWindowBuilder,
};
use tauri_plugin_opener::OpenerExt;
use url::Url;

use navigation::{Context, Decision, Request};
use server::ServerStore;

/// One line per event on stderr, in debug builds only. Never pass secrets
/// (nonce, verifier, code, launch token) to it.
#[macro_export]
macro_rules! dlog {
    ($($arg:tt)*) => {
        if cfg!(debug_assertions) {
            eprintln!("[wafflebase-desktop] {}", format!($($arg)*));
        }
    };
}

const MAIN_WINDOW: &str = "main";
#[cfg(desktop)]
const CHANGE_SERVER_ID: &str = "change-server";
#[cfg(desktop)]
const CHECK_UPDATES_ID: &str = "check-updates";
#[cfg(desktop)]
const BACK_ID: &str = "nav-back";
#[cfg(desktop)]
const FORWARD_ID: &str = "nav-forward";
#[cfg(desktop)]
const RELOAD_ID: &str = "nav-reload";
#[cfg(desktop)]
const NEW_WINDOW_ID: &str = "new-window";
#[cfg(desktop)]
const COPY_LINK_ID: &str = "copy-link";
#[cfg(desktop)]
const OPEN_IN_BROWSER_ID: &str = "open-in-browser";
#[cfg(desktop)]
const ZOOM_IN_ID: &str = "zoom-in";
#[cfg(desktop)]
const ZOOM_OUT_ID: &str = "zoom-out";
#[cfg(desktop)]
const ACTUAL_SIZE_ID: &str = "zoom-actual-size";
#[cfg(desktop)]
const MINIMIZE_ID: &str = "window-minimize";
#[cfg(desktop)]
const SETTINGS_ID: &str = "settings";
#[cfg(desktop)]
const QUIT_ID: &str = "quit";
#[cfg(desktop)]
const HELP_ID: &str = "help";

/// Help › Wafflebase Help: the user guide on the official site, whichever
/// server the app is pointed at.
#[cfg(desktop)]
const HELP_URL: &str = "https://wafflebase.io/docs/";

/// The OS this shell was built for, as the marker names it. Android is not
/// built; it would need a name of its own here first.
const PLATFORM: &str = if cfg!(target_os = "ios") {
    "ios"
} else if cfg!(target_os = "macos") {
    "macos"
} else if cfg!(windows) {
    "windows"
} else {
    "linux"
};

/// Run in every page before its own scripts, so the frontend can tell it is
/// inside the app (`isDesktopShell` in `packages/frontend`), and on which
/// platform: `"ios"`, `"macos"`, `"windows"` or `"linux"`. It is a capability
/// flag, not an identity: the frontend uses it only to turn on its offline
/// app shell here and not, for now, on the web (§10), and to offer what only
/// the shell can do (on `"ios"`, the account menu's Change server…).
///
/// `downloadEvents: true` says the shell reports every download the page
/// starts with a `wafflebase:download-finished` event
/// (`navigation::download_finished_script`). An older shell, without the
/// field, sends none, and the frontend takes a requested save as done.
///
/// `launchScreen: true`, present only when `launch_screen`, says the shell
/// keeps the launch screen behind a clear webview (`configure_ios_webview`),
/// so a page that paints nothing while it loads shows the launch screen
/// rather than a blank window. The frontend makes its first load transparent
/// only then: an older iOS shell, without the field, gets its opaque splash.
fn desktop_marker_script(version: &str, platform: &str, launch_screen: bool) -> String {
    let launch_screen = if launch_screen {
        ", launchScreen: true"
    } else {
        ""
    };
    format!(
        "Object.defineProperty(window, '__WAFFLEBASE_DESKTOP__', {{ value: Object.freeze({{ version: {version:?}, platform: {platform:?}, downloadEvents: true{launch_screen} }}) }});"
    )
}

/// Whether this build keeps the launch screen behind a clear webview: iOS
/// builds, where `configure_ios_webview` runs on every window. The marker is
/// fixed when the window is built, before that runs, so it says what the
/// build does, not what happened: if the storyboard cannot be loaded at run
/// time (not in the bundle, no initial view), the webview is still clear over
/// the `LaunchBackground` colour, and a transparent first load shows that
/// plain background without the logo. Never blank or black, but no lockup:
/// the price of a static flag, for a failure a test on the bundle's
/// storyboard (`the_view_behind_the_webview_is_the_launch_storyboard`) keeps
/// out of a release.
const LAUNCH_SCREEN_BEHIND_WEBVIEW: bool = cfg!(target_os = "ios");

/// Turns the page's new-window requests into navigations of its own window
/// on iOS, where no new-window hook exists (see the script).
#[cfg(mobile)]
const MOBILE_NEW_WINDOW_SCRIPT: &str = include_str!("mobile_new_window.js");

/// Development override for the saved server.
const SERVER_ENV: &str = "WAFFLEBASE_DESKTOP_SERVER";

pub struct AppState {
    store: ServerStore,
    frontend: RwLock<Option<Url>>,
    signin: signin::SignIn,
    connection: connection::Connection,
    #[cfg(desktop)]
    window_seq: AtomicU32,
    #[cfg(desktop)]
    zoom: zoom::Zoom,
    /// Created on first Copy Link and kept: on X11 the copied text is served
    /// by its owner, so dropping it would empty the clipboard.
    #[cfg(desktop)]
    clipboard: std::sync::Mutex<Option<arboard::Clipboard>>,
    #[cfg(desktop)]
    close_guard: close_guard::CloseGuard,
    #[cfg(debug_assertions)]
    smoke_signin_started: std::sync::atomic::AtomicBool,
}

impl AppState {
    fn frontend(&self) -> Option<Url> {
        self.frontend
            .read()
            .unwrap_or_else(|e| e.into_inner())
            .clone()
    }

    fn set_frontend(&self, url: Option<Url>) {
        *self.frontend.write().unwrap_or_else(|e| e.into_inner()) = url;
    }
}

/// A bundled page's URL: `tauri://localhost/<path>` on macOS, iOS and Linux,
/// `http://tauri.localhost/<path>` on Windows and Android, the split Tauri's
/// own `tauri_protocol_url` makes.
pub(crate) fn bundled_url(path: &str) -> Url {
    let base = if cfg!(windows) || cfg!(target_os = "android") {
        "http://tauri.localhost/"
    } else {
        "tauri://localhost/"
    };
    Url::parse(base)
        .and_then(|b| b.join(path))
        .expect("bundled page URL is valid")
}

/// A URL with its query and fragment dropped, for debug logs.
fn log_url(url: &Url) -> String {
    match url.host_str() {
        Some(host) => match url.port() {
            Some(port) => format!("{}://{host}:{port}{}", url.scheme(), url.path()),
            None => format!("{}://{host}{}", url.scheme(), url.path()),
        },
        None => format!("{}:", url.scheme()),
    }
}

/// Decide for a request from window `label`, whose current page is
/// `current` when the caller knows it.
fn decide<R: Runtime>(
    app: &AppHandle<R>,
    label: &str,
    url: &Url,
    request: Request,
    current: Option<&Url>,
) -> Decision {
    let state = app.state::<AppState>();
    let frontend = state.frontend();
    let session_post = state.signin.session_post_for(label);
    navigation::decide(
        url,
        request,
        Context {
            frontend: frontend.as_ref(),
            current,
            session_post: session_post.as_ref(),
        },
    )
}

/// A same-window navigation to a web sign-in link. Whether to take it over
/// depends on the page the window shows now (the frontend's `/login` only),
/// and the frontend reaches `/login` by client-side routing, which fires no
/// page-load event, so the window's URL is read here, after the navigation
/// was cancelled. Reading it inside the navigation callback would wait on the
/// main thread that is running the callback.
fn decide_sign_in_link<R: Runtime>(app: &AppHandle<R>, label: &str, target: Url) {
    let app = app.clone();
    let label = label.to_string();
    tauri::async_runtime::spawn(async move {
        let current = app
            .get_webview_window(&label)
            .and_then(|window| window.url().ok());
        let decision = decide(&app, &label, &target, Request::Navigate, current.as_ref());
        dlog!(
            "sign-in link {} from {} -> {:?}",
            log_url(&target),
            current
                .as_ref()
                .map(log_url)
                .unwrap_or_else(|| "unknown".into()),
            decision
        );
        match decision {
            Decision::StartSignIn {
                provider,
                backend,
                return_to,
            } => signin::start(&app, &label, provider, backend, return_to),
            Decision::OpenExternal => open_external(&app, &target),
            // A web sign-in link is always one of the two above.
            _ => {}
        }
    });
}

/// The folder downloads are saved in: Downloads on the desktop. On iOS the
/// app's `Documents`, the one container folder the Files app shows (under
/// On My iPhone › Wafflebase, with `UIFileSharingEnabled` and
/// `LSSupportsOpeningDocumentsInPlace` in `Info.plist`); `download_dir()`
/// there is the container's `Downloads`, which nothing shows.
fn download_folder<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<std::path::PathBuf> {
    if cfg!(target_os = "ios") {
        app.path().document_dir()
    } else {
        app.path().download_dir()
    }
}

/// Tell the page in `webview` how its download of `url` ended
/// (`navigation::download_finished_script`). Run off the download hook,
/// which is a webview delegate call: on the main thread Tauri's `eval` is
/// handled synchronously, re-entering the runtime from inside WebKit's
/// callback (and on Windows, inside WebView2's, where window work from a
/// webview callback deadlocks). Spawned, it goes through the event loop
/// once the callback has returned, as the new-window hook does for
/// `open_app_window`.
fn report_download<R: Runtime>(webview: Webview<R>, url: &Url, success: bool) {
    let script = navigation::download_finished_script(url, success);
    tauri::async_runtime::spawn(async move {
        if let Err(e) = webview.eval(script) {
            dlog!("could not report a download to the page: {e}");
        }
    });
}

fn open_external<R: Runtime>(app: &AppHandle<R>, url: &Url) {
    if let Err(e) = app.opener().open_url(url.as_str(), None::<&str>) {
        dlog!("could not open {} externally: {e}", log_url(url));
    }
}

/// Build an app window with the navigation, new-window and download policy
/// attached. Every window, the first and the ones `window.open` asks for,
/// goes through here.
fn build_window<R: Runtime>(
    app: &AppHandle<R>,
    label: &str,
    url: WebviewUrl,
) -> tauri::Result<WebviewWindow<R>> {
    let nav_app = app.clone();
    let nav_label = label.to_string();
    let new_app = app.clone();
    let new_label = label.to_string();
    let dl_app = app.clone();
    let dl_pending = std::sync::Mutex::new(navigation::PendingDownloads::default());

    let builder = WebviewWindowBuilder::new(app, label, url)
        .initialization_script(desktop_marker_script(
            &app.package_info().version.to_string(),
            PLATFORM,
            LAUNCH_SCREEN_BEHIND_WEBVIEW,
        ))
        .title("Wafflebase")
        .on_document_title_changed(|window, title| {
            let _ = window.set_title(&window_title(&title));
            // Client-side routing retitles the page without a load: keep the
            // saved windows current, and restore once sign-in lands.
            #[cfg(desktop)]
            tabs::page_changed(&window);
        });
    #[cfg(mobile)]
    let builder = builder.initialization_script(MOBILE_NEW_WINDOW_SCRIPT);
    // No Previous / Next / Done bar over the keyboard: it is a web form's, it
    // takes 44pt from the document, and the editors have their own Done.
    // Returning `None` from UIKit's public `inputAccessoryView` removes it.
    #[cfg(target_os = "ios")]
    let builder = builder.with_input_accessory_view_builder(|_| None);
    // A size is a desktop window's: on iOS it would set the webview's frame,
    // laying the page out 1280pt wide past the screen's edge.
    #[cfg(desktop)]
    let builder = builder
        .inner_size(1280.0, 800.0)
        .min_inner_size(480.0, 360.0);
    // Finder drops reach the page's HTML5 handlers (Tauri's own handler
    // swallows them, and its drop events need IPC the frontend lacks), and a
    // hidden or minimized window keeps syncing (macOS 14+).
    #[cfg(desktop)]
    let builder = builder
        .disable_drag_drop_handler()
        .background_throttling(tauri::utils::config::BackgroundThrottlingPolicy::Disabled);
    #[cfg(desktop)]
    let builder = tabs::prepare(app, label, builder);
    let window = builder
        .on_navigation(move |url| {
            if navigation::web_sign_in_provider(url).is_some() {
                decide_sign_in_link(&nav_app, &nav_label, url.clone());
                return false;
            }
            let decision = decide(&nav_app, &nav_label, url, Request::Navigate, None);
            dlog!("navigation {} -> {:?}", log_url(url), decision);
            match decision {
                Decision::Allow => true,
                Decision::AllowSessionPost => {
                    // One-shot: the first navigation consumes it.
                    let allowed = nav_app
                        .state::<AppState>()
                        .signin
                        .take_session_post(&nav_label, url);
                    dlog!("session POST allowance consumed: {allowed}");
                    allowed
                }
                Decision::OpenExternal => {
                    // The session POST's redirect, sent somewhere other than
                    // the chosen server: report it in the window rather than
                    // open the frontend's sign-in result in the browser.
                    if nav_app
                        .state::<AppState>()
                        .signin
                        .redirected_away_after_post(&nav_label)
                    {
                        dlog!("session POST redirected off the frontend; sign-in failed");
                        if let Some(window) = nav_app.get_webview_window(&nav_label) {
                            let _ = window.navigate(bundled_url("signin.html"));
                        }
                        return false;
                    }
                    open_external(&nav_app, url);
                    false
                }
                // Web sign-in links were diverted above, and `decide` with no
                // current page never takes one over.
                Decision::StartSignIn { .. } | Decision::OpenAppWindow | Decision::Deny => false,
            }
        })
        .on_new_window(move |url, _features| {
            let decision = decide(&new_app, &new_label, &url, Request::NewWindow, None);
            dlog!("new window {} -> {:?}", log_url(&url), decision);
            match decision {
                #[cfg(desktop)]
                Decision::OpenAppWindow => {
                    // Built off this callback: creating a window from inside a
                    // webview delegate call deadlocks on Windows.
                    let app = new_app.clone();
                    let opener = new_label.clone();
                    tauri::async_runtime::spawn(async move {
                        tabs::open_tab(&app, url, Some(&opener));
                    });
                }
                // Never asked on iOS: wry has no new-window hook there, and
                // `MOBILE_NEW_WINDOW_SCRIPT` turns the request into a
                // navigation of this window, which `on_navigation` decides.
                #[cfg(mobile)]
                Decision::OpenAppWindow => {}
                Decision::OpenExternal => open_external(&new_app, &url),
                // A new window never starts sign-in or gets the session POST.
                Decision::StartSignIn { .. }
                | Decision::AllowSessionPost
                | Decision::Allow
                | Decision::Deny => {}
            }
            NewWindowResponse::Deny
        })
        .on_download(move |webview, event| {
            match event {
                DownloadEvent::Requested { url, destination } => {
                    let frontend = dl_app.state::<AppState>().frontend();
                    if !navigation::download_allowed(&url, frontend.as_ref()) {
                        // Still reported: the page that clicked it would
                        // otherwise wait out its timeout. The event names only
                        // the URL that page itself clicked, in that page.
                        dlog!("download {} refused: not from the frontend", log_url(&url));
                        report_download(webview, &url, false);
                        return false;
                    }
                    let suggested = destination
                        .file_name()
                        .map(|n| n.to_string_lossy().into_owned())
                        .unwrap_or_default();
                    match download_folder(&dl_app) {
                        Ok(dir) => {
                            *destination = navigation::download_destination(&dir, &suggested);
                            dlog!("download {} -> {}", log_url(&url), destination.display());
                            dl_pending
                                .lock()
                                .unwrap_or_else(|e| e.into_inner())
                                .accepted(url);
                        }
                        Err(e) => {
                            dlog!("no downloads folder ({e}); refusing the download");
                            report_download(webview, &url, false);
                            return false;
                        }
                    }
                }
                DownloadEvent::Finished { url, success, .. } => {
                    dlog!("download {} finished, success: {success}", log_url(&url));
                    if dl_pending
                        .lock()
                        .unwrap_or_else(|e| e.into_inner())
                        .finished(&url)
                    {
                        report_download(webview, &url, success);
                    }
                }
                _ => {}
            }
            true
        })
        .on_page_load(|window, payload| {
            let state = window.state::<AppState>();
            let on_frontend = state
                .frontend()
                .is_some_and(|f| f.origin() == payload.url().origin());
            if payload.event() != PageLoadEvent::Finished {
                // A commit: the only sign, on macOS, that a load of the
                // unreachable server's start page is being served from a
                // Service Worker's cache, and on iOS that the launch page's
                // document is up (`Connection::launch_page_loaded_within`).
                state.connection.page_started(
                    window.label(),
                    connection::is_offline_page(payload.url()),
                    on_frontend,
                );
                return;
            }
            dlog!("page loaded {}", log_url(payload.url()));
            state.connection.page_loaded(
                window.label(),
                connection::is_offline_page(payload.url()),
                on_frontend,
            );
            let bundled = navigation::is_bundled(payload.url());
            if state
                .signin
                .page_loaded(window.label(), on_frontend, bundled)
                == signin::PageCheck::Unexpected
            {
                dlog!("sign-in window loaded an unexpected page; showing the error");
                let window = window.clone();
                tauri::async_runtime::spawn(async move {
                    let _ = window.navigate(bundled_url("signin.html"));
                });
            }
            // The push token and a tapped notification's page (push.rs),
            // and the share extension's token (share_token.rs).
            #[cfg(target_os = "ios")]
            if on_frontend && window.label() == MAIN_WINDOW {
                if let Some(frontend) = state.frontend() {
                    push::frontend_loaded(&window, &frontend);
                    share_token::frontend_loaded(&window, &frontend);
                }
            }
            #[cfg(desktop)]
            tabs::page_changed(&window);
            #[cfg(debug_assertions)]
            smoke_signin(&window, payload.url());
        })
        .build()?;
    #[cfg(desktop)]
    tabs::built(&window);
    allow_swipe_navigation(&window);
    #[cfg(target_os = "ios")]
    configure_ios_webview(&window);
    Ok(window)
}

/// The asset-catalog colour set the native launch screen is drawn on
/// (`gen/apple/Assets.xcassets`, written by `scripts/launch-assets.mjs`):
/// `#FFFFFF`, and `#09090B` in dark mode, the frontend's own background.
#[cfg(any(target_os = "ios", test))]
const LAUNCH_BACKGROUND: &str = "LaunchBackground";

/// The launch screen's storyboard, by the name the app's `Info.plist` gives
/// it (`UILaunchStoryboardName`, from `gen/apple/project.yml`) when it gives
/// one.
#[cfg(any(target_os = "ios", test))]
const LAUNCH_STORYBOARD: &str = "LaunchScreen";

/// Set up the iOS webview for a seamless launch, as soon as it is built.
///
/// - **The launch screen behind the webview.** The launch storyboard's
///   view is loaded and put below the webview in tao's root view, which the
///   webview fills, pinned to its four edges, so its safe area is the
///   screen's and its constraints lay it out exactly as on the launch screen.
///   The webview and its scroll view are clear (wry already makes the
///   webview non-opaque), so whenever WebKit shows nothing, the launch screen
///   shows through, identical to the real one whatever it is designed to
///   show: the storyboard is the one source of the design. That is the case
///   after a cross-origin navigation (the launch page to the server,
///   `tauri://` to `https://`): WebKit swaps processes, drops the old page's
///   layers and shows only the webview's own background until the new
///   page's first paint, about 0.7 s on the simulator, which no ordering on
///   the shell's side avoids. The logo is drawn here only: the pages over it
///   while the app starts (the launch page, the frontend while it loads)
///   are transparent and draw none, so no web frame can misplace it, and
///   every page after them paints an opaque background over it (the bundled
///   pages' `--bg`, the frontend's `bg-background`).
///
///   Only the view is kept, not its view controller: the superview retains
///   it, and a launch screen's controller has no behaviour of its own (iOS
///   allows it none). Layout, the safe area and trait changes (dark mode,
///   for the catalog's colours) reach a view through the view hierarchy, so
///   adding the controller as tao's child would add nothing.
///
///   The root view and the UIWindow, which shows only at the corners of a
///   rotation, get the storyboard view's background, or the
///   `LaunchBackground` colour until it is loaded. A storyboard that is not
///   in the bundle is skipped (asking UIKit for it would raise an
///   Objective-C exception), leaving that colour alone behind the webview.
/// - **Safe area.** The scroll view's `contentInsetAdjustmentBehavior` is
///   `Never` (wry leaves UIKit's `automatic`). With `automatic`, UIKit insets
///   the scroll view by the safe area and WebKit lays a new page out in the
///   smaller viewport first (778pt of an 874pt screen, measured on an
///   iPhone 16 Pro simulator) while `env(safe-area-inset-*)` already reports
///   the insets, then corrects it about half a second later: anything
///   placed from the safe area, the launch page's status and the
///   frontend's first screen included, jumps by the insets' difference. The pages declare
///   `viewport-fit=cover` and place themselves from `env()`, as Capacitor's
///   default assumes too.
#[cfg(target_os = "ios")]
fn configure_ios_webview<R: Runtime>(window: &WebviewWindow<R>) {
    let configured = window.with_webview(|webview| {
        use objc2::rc::Retained;
        use objc2::{msg_send, MainThreadOnly};
        use objc2_foundation::{ns_string, NSBundle, NSString};
        use objc2_ui_kit::{
            UIColor, UIScrollView, UIScrollViewContentInsetAdjustmentBehavior, UIView,
        };
        // Deprecated for visionOS only, which this app is not built for.
        #[allow(deprecated)]
        use objc2_ui_kit::UIStoryboard;

        // SAFETY: on iOS `inner` is the window's WKWebView, a UIView that
        // lives as long as the window, and this runs on the main thread.
        let Some(view) = (unsafe { webview.inner().cast::<UIView>().as_ref() }) else {
            return;
        };
        // SAFETY: `scrollView` is WKWebView's, a UIScrollView.
        let scroll: Retained<UIScrollView> = unsafe { msg_send![view, scrollView] };
        scroll.setContentInsetAdjustmentBehavior(UIScrollViewContentInsetAdjustmentBehavior::Never);

        let clear = UIColor::clearColor();
        view.setBackgroundColor(Some(&clear));
        scroll.setBackgroundColor(Some(&clear));

        // tao's root view, which the webview fills.
        let Some(root) = view.superview() else {
            dlog!("the webview has no superview; no launch screen behind it");
            return;
        };
        let background = UIColor::colorNamed(&NSString::from_str(LAUNCH_BACKGROUND))
            .unwrap_or_else(|| {
                dlog!("no {LAUNCH_BACKGROUND} colour in the asset catalog");
                UIColor::systemBackgroundColor()
            });
        root.setBackgroundColor(Some(&background));
        if let Some(window) = root.superview() {
            window.setBackgroundColor(Some(&background));
        }

        let bundle = NSBundle::mainBundle();
        let name = bundle
            .objectForInfoDictionaryKey(ns_string!("UILaunchStoryboardName"))
            .and_then(|name| name.downcast::<NSString>().ok())
            .unwrap_or_else(|| NSString::from_str(LAUNCH_STORYBOARD));
        if bundle
            .pathForResource_ofType(Some(&name), Some(ns_string!("storyboardc")))
            .is_none()
        {
            dlog!("no launch storyboard {name} in the bundle; none behind the webview");
            return;
        }
        // Deprecated for visionOS only, which this app is not built for.
        #[allow(deprecated)]
        let launch = UIStoryboard::storyboardWithName_bundle(&name, Some(&bundle), view.mtm())
            .instantiateInitialViewController()
            .and_then(|controller| controller.view());
        let Some(launch) = launch else {
            dlog!("the launch storyboard {name} has no initial view");
            return;
        };
        // The rotation corners follow the design too.
        if let Some(color) = launch.backgroundColor() {
            root.setBackgroundColor(Some(&color));
            if let Some(window) = root.superview() {
                window.setBackgroundColor(Some(&color));
            }
        }
        launch.setTranslatesAutoresizingMaskIntoConstraints(false);
        root.insertSubview_belowSubview(&launch, view);
        for constraint in [
            launch
                .leadingAnchor()
                .constraintEqualToAnchor(&root.leadingAnchor()),
            launch
                .trailingAnchor()
                .constraintEqualToAnchor(&root.trailingAnchor()),
            launch
                .topAnchor()
                .constraintEqualToAnchor(&root.topAnchor()),
            launch
                .bottomAnchor()
                .constraintEqualToAnchor(&root.bottomAnchor()),
        ] {
            constraint.setActive(true);
        }
    });
    if let Err(e) = configured {
        dlog!("could not configure the webview: {e}");
    }
}

/// A new app window, `window-<n>`, at `url`: a `window.open` the policy
/// keeps in the app, and File > New Window.
#[cfg(desktop)]
fn open_app_window<R: Runtime>(app: &AppHandle<R>, url: Url) {
    let seq = app
        .state::<AppState>()
        .window_seq
        .fetch_add(1, Ordering::SeqCst);
    let label = format!("window-{seq}");
    if let Err(e) = build_window(app, &label, WebviewUrl::External(url)) {
        dlog!("could not open a new window: {e}");
    }
}

/// The trackpad's two-finger back/forward swipe on macOS, off by default in
/// WKWebView. A swipe to a page the history holds is an ordinary navigation
/// to wry, so it goes through `on_navigation` like any other; one between
/// entries the frontend pushed is a same-document change, as `history.back()`
/// is.
#[cfg(target_os = "macos")]
fn allow_swipe_navigation<R: Runtime>(window: &WebviewWindow<R>) {
    let result = window.with_webview(|webview| {
        // SAFETY: on macOS `inner()` is the window's live `WKWebView`, and
        // `with_webview` runs this on the main thread, which AppKit needs.
        unsafe {
            let wk = &*webview.inner().cast::<objc2_web_kit::WKWebView>();
            wk.setAllowsBackForwardNavigationGestures(true);
        }
    });
    if let Err(e) = result {
        dlog!("could not turn on swipe navigation: {e}");
    }
}

#[cfg(not(target_os = "macos"))]
fn allow_swipe_navigation<R: Runtime>(_window: &WebviewWindow<R>) {}

/// Debug-build smoke hook: with `WAFFLEBASE_DESKTOP_SMOKE_SIGNIN=<backend>`,
/// the first time the main window finishes loading the server's frontend,
/// start sign-in against that backend exactly as an intercepted
/// `/auth/github` navigation would.
#[cfg(debug_assertions)]
fn smoke_signin<R: Runtime>(window: &WebviewWindow<R>, url: &Url) {
    if window.label() != MAIN_WINDOW {
        return;
    }
    let Some(raw) = std::env::var_os("WAFFLEBASE_DESKTOP_SMOKE_SIGNIN") else {
        return;
    };
    let app = window.app_handle();
    let state = app.state::<AppState>();
    let on_frontend = state.frontend().is_some_and(|f| f.origin() == url.origin());
    if !on_frontend || state.smoke_signin_started.swap(true, Ordering::SeqCst) {
        return;
    }
    let raw = raw.to_string_lossy();
    if let Some(backend) = raw.strip_prefix("click:") {
        // Exercise the real intercept: sign out if a session survived from
        // an earlier run, then click the login page's own GitHub link, so
        // the navigation goes through the same-window `/login` rule. The
        // sign-out lands on `/login?returnTo=/templates`, so a run that
        // ends on `/templates` has carried `returnTo` through. Re-armed on every frontend load; `sessionStorage` keeps the
        // script from signing out again or clicking twice.
        state.smoke_signin_started.store(false, Ordering::SeqCst);
        let script = format!(
            r#"(function () {{
  if (sessionStorage.getItem('wbSmokeClicked')) return;
  var started = Date.now();
  var timer = setInterval(function () {{
    var link = document.querySelector('a[href*="/auth/github"]');
    if (link && location.pathname === '/login') {{
      clearInterval(timer);
      sessionStorage.setItem('wbSmokeClicked', '1');
      link.click();
    }} else if (Date.now() - started > 3000 && !sessionStorage.getItem('wbSmokeSignedOut')) {{
      clearInterval(timer);
      sessionStorage.setItem('wbSmokeSignedOut', '1');
      fetch({backend:?} + '/auth/logout', {{ method: 'POST', credentials: 'include' }})
        .finally(function () {{ location.href = '/login?returnTo=%2Ftemplates'; }});
    }} else if (Date.now() - started > 15000) {{
      clearInterval(timer);
    }}
  }}, 200);
}})();"#
        );
        dlog!("smoke: clicking the login page's GitHub link");
        let _ = window.eval(&script);
        return;
    }
    match Url::parse(&raw)
        .ok()
        .filter(|u| matches!(u.scheme(), "http" | "https"))
    {
        Some(backend) => {
            let backend = Url::parse(&backend.origin().ascii_serialization())
                .expect("origin serializes to a URL");
            dlog!(
                "smoke: starting sign-in against {}",
                server::origin_string(&backend)
            );
            signin::start(
                app,
                MAIN_WINDOW,
                navigation::Provider::GitHub,
                backend,
                None,
            );
        }
        None => dlog!("smoke: WAFFLEBASE_DESKTOP_SMOKE_SIGNIN is not an http(s) URL"),
    }
}

/// Window `label`, or else the main window, or else any open one: the main
/// window can be closed while windows opened from it stay.
pub(crate) fn window_or_any<R: Runtime>(
    app: &AppHandle<R>,
    label: &str,
) -> Option<WebviewWindow<R>> {
    app.get_webview_window(label)
        .or_else(|| app.get_webview_window(MAIN_WINDOW))
        .or_else(|| {
            let mut windows: Vec<_> = app.webview_windows().into_iter().collect();
            windows.sort_by(|a, b| a.0.cmp(&b.0));
            windows.into_iter().next().map(|(_, w)| w)
        })
}

/// Raise `window` in front of the user's other windows. A no-op on mobile,
/// where the app's one window is the screen.
pub(crate) fn bring_to_front<R: Runtime>(window: &WebviewWindow<R>) {
    #[cfg(desktop)]
    {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
    #[cfg(mobile)]
    let _ = window;
}

/// Raise the main window, or any open one; with none left (macOS keeps the
/// app running after its last window closes), open a new main window.
#[cfg(desktop)]
fn focus_main<R: Runtime>(app: &AppHandle<R>) {
    match window_or_any(app, MAIN_WINDOW) {
        Some(window) => bring_to_front(&window),
        None => open_main_window(app),
    }
}

/// A new main window on the chosen server, as at launch (the probe builds
/// it once the server answers, `connection::open`), or on the picker when
/// there is no server.
#[cfg(desktop)]
fn open_main_window<R: Runtime>(app: &AppHandle<R>) {
    dlog!("no window left; opening a new main window");
    match app.state::<AppState>().frontend() {
        Some(origin) => connection::open(app, MAIN_WINDOW, origin),
        None => open_picker_window(app),
    }
}

/// A new main window on the server picker. Built off the caller, which may
/// be a menu or run-loop callback: creating a webview inside one deadlocks
/// on Windows.
#[cfg(desktop)]
fn open_picker_window<R: Runtime>(app: &AppHandle<R>) {
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        if let Err(e) = build_window(&app, MAIN_WINDOW, WebviewUrl::App("index.html".into())) {
            dlog!("could not open the server picker: {e}");
        }
    });
}

/// Change server…: stop what the app is doing with the current server and
/// show the picker in the main window (or any open one, or a new one). A
/// page there with unsaved work is asked about first; on Cancel nothing
/// changes.
#[cfg(desktop)]
fn show_server_picker<R: Runtime>(app: &AppHandle<R>) {
    let Some(window) = window_or_any(app, MAIN_WINDOW) else {
        let state = app.state::<AppState>();
        state.signin.cancel();
        state.connection.stop();
        open_picker_window(app);
        return;
    };
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        let prompt = &close_guard::LEAVE_FOR_PICKER;
        if !close_guard::confirm_discard(&app, [window.clone()], prompt).await {
            return;
        }
        let state = app.state::<AppState>();
        state.signin.cancel();
        state.connection.stop();
        let _ = window.navigate(bundled_url("index.html"));
        bring_to_front(&window);
    });
}

/// The frontend's settings page, when `current` is a page on the frontend:
/// where the app menu's Settings… sends the focused window. `None` on a
/// bundled page (the picker, the unreachable-server page) or with no server.
#[cfg(desktop)]
fn settings_url(current: &Url, frontend: Option<&Url>) -> Option<Url> {
    let frontend = frontend?;
    if current.origin() != frontend.origin() {
        return None;
    }
    frontend.join("/settings").ok()
}

/// Sends the page to `url` (same origin) by a client-side route change, the
/// way the frontend's own links do: `pushState` with the history state
/// React Router keeps (`idx`, so Back returns here), then the `popstate` it
/// listens to. A full load would also reload the shell around the page. It
/// bypasses the page's navigation guard, so the caller asks about unsynced
/// work first. Falls back to a load if the History API refuses.
#[cfg(desktop)]
fn client_route_script(url: &Url) -> String {
    let path = match url.query() {
        Some(query) => format!("{}?{query}", url.path()),
        None => url.path().to_string(),
    };
    format!(
        "(function () {{ var to = {path:?}; if (location.pathname + location.search === to) return; \
         try {{ var idx = history.state && typeof history.state.idx === 'number' ? history.state.idx + 1 : 0; \
         history.pushState({{ usr: null, key: Math.random().toString(36).slice(2, 10), idx: idx }}, '', to); \
         window.dispatchEvent(new PopStateEvent('popstate', {{ state: history.state }})); }} \
         catch (e) {{ location.assign(to); }} }})()"
    )
}

/// App menu › Settings…: the focused window to the frontend's settings page.
/// On a bundled page (connecting, sign-in, handoff, offline, the picker) it
/// only raises the window: opening the picker from there would cancel a
/// sign-in in flight or the connection to the chosen server, which Change
/// server… does on purpose and Settings… must not. With no server chosen
/// the picker is the settings, and it is shown.
#[cfg(desktop)]
fn open_settings<R: Runtime>(app: &AppHandle<R>) {
    let frontend = app.state::<AppState>().frontend();
    let Some(window) = focused_window(app) else {
        // No window left (macOS): reopen one; Settings is a click away.
        match frontend {
            Some(_) => open_main_window(app),
            None => show_server_picker(app),
        }
        return;
    };
    let current = window.url().ok();
    match settings_action(current.as_ref(), frontend.as_ref()) {
        SettingsAction::Route(url) => {
            // The route change unmounts the page's document, and with it any
            // change not yet synced: the page's own guard never sees it (it
            // wraps the router's push, not `history`), so the shell asks
            // first, as Close does. Off the menu callback: the page's answer
            // comes back through the event loop this callback runs on.
            let app = app.clone();
            tauri::async_runtime::spawn(async move {
                let prompt = &close_guard::OPEN_SETTINGS;
                if !close_guard::confirm_discard(&app, [window.clone()], prompt).await {
                    return;
                }
                dlog!("settings: {}", log_url(&url));
                if let Err(e) = window.eval(client_route_script(&url)) {
                    dlog!("could not open settings in the page ({e}); loading it");
                    let _ = window.navigate(url);
                }
                bring_to_front(&window);
            });
        }
        SettingsAction::Picker => show_server_picker(app),
        SettingsAction::Raise => bring_to_front(&window),
    }
}

/// What Settings… does with the focused window.
#[cfg(desktop)]
#[derive(Debug, PartialEq, Eq)]
enum SettingsAction {
    /// A frontend page: route it to the settings page.
    Route(Url),
    /// No server chosen: the picker is the only setting.
    Picker,
    /// A bundled page for the chosen server, or the settings page itself:
    /// leave it be.
    Raise,
}

#[cfg(desktop)]
fn settings_action(current: Option<&Url>, frontend: Option<&Url>) -> SettingsAction {
    if frontend.is_none() {
        return SettingsAction::Picker;
    }
    match current.and_then(|current| Some((current, settings_url(current, frontend)?))) {
        // Already there: nothing to leave, so nothing to ask about.
        Some((current, url)) if current.path() == url.path() => SettingsAction::Raise,
        Some((_, url)) => SettingsAction::Route(url),
        None => SettingsAction::Raise,
    }
}

/// The default app menu (with its Edit menu, which macOS needs for
/// Cmd+C/V/X/Z/A to reach the webview) plus "Check for Updates…",
/// "Change server…", the File menu's window and link commands and the View
/// menu's navigation and zoom, with Window › Minimize's Cmd+M dropped.
#[cfg(desktop)]
fn build_menu<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<Menu<R>> {
    let menu = Menu::default(app)?;
    let updates = MenuItem::with_id(
        app,
        CHECK_UPDATES_ID,
        "Check for Updates…",
        true,
        None::<&str>,
    )?;
    let change = MenuItem::with_id(app, CHANGE_SERVER_ID, "Change server…", true, None::<&str>)?;
    // Cmd+, on a Mac only, where Docs' subscript moved off it in the shell
    // (Ctrl+Cmd+-). Elsewhere Ctrl+, stays Docs' subscript: no accelerator.
    let settings_accelerator = cfg!(target_os = "macos").then_some("Cmd+,");
    let settings = MenuItem::with_id(app, SETTINGS_ID, "Settings…", true, settings_accelerator)?;
    let settings_separator = PredefinedMenuItem::separator(app)?;
    let items = menu.items()?;
    // macOS: the first submenu is the app menu. Elsewhere: the File menu.
    let target = if cfg!(target_os = "macos") {
        items.first().and_then(MenuItemKind::as_submenu).cloned()
    } else {
        items
            .iter()
            .filter_map(MenuItemKind::as_submenu)
            .find(|s| s.text().is_ok_and(|t| t == "File"))
            .cloned()
    };
    match target {
        // After "About" and its separator on macOS, Settings… first in its
        // own group as the HIG places it.
        Some(submenu) if cfg!(target_os = "macos") => {
            submenu.insert_items(&[&settings, &settings_separator, &updates, &change], 2)?;
        }
        // First in File elsewhere.
        Some(submenu) => {
            submenu.insert_items(&[&updates, &change, &settings], 0)?;
        }
        None => {
            let file = Submenu::with_items(app, "File", true, &[&updates, &change, &settings])?;
            menu.prepend(&file)?;
        }
    }

    // Cmd/Ctrl+N and Cmd/Ctrl+T are free in every editor. Copy Link has no
    // accelerator: Cmd/Ctrl+Shift+C, the usual one, copies formatting in Docs.
    let new_tab = MenuItem::with_id(app, tabs::NEW_TAB_ID, "New Tab", true, Some("CmdOrCtrl+T"))?;
    let new_window =
        MenuItem::with_id(app, NEW_WINDOW_ID, "New Window", true, Some("CmdOrCtrl+N"))?;
    let copy_link = MenuItem::with_id(app, COPY_LINK_ID, "Copy Link", true, None::<&str>)?;
    let open_in_browser = MenuItem::with_id(
        app,
        OPEN_IN_BROWSER_ID,
        "Open in Browser",
        true,
        None::<&str>,
    )?;
    let file_separators = [
        PredefinedMenuItem::separator(app)?,
        PredefinedMenuItem::separator(app)?,
    ];
    // There is one now: the default's, or the one made above (Linux).
    if let Some(file) = menu
        .items()?
        .iter()
        .filter_map(MenuItemKind::as_submenu)
        .find(|s| s.text().is_ok_and(|t| t == "File"))
    {
        file.insert_items(
            &[
                &new_tab,
                &new_window,
                &file_separators[0],
                &copy_link,
                &open_in_browser,
                &file_separators[1],
            ],
            0,
        )?;
    }

    // The window has no toolbar, so a page the app has no way out of (a
    // template landing, an error) would otherwise be a dead end. Deliberately
    // without the browser's accelerators: a menu accelerator wins over the
    // page, and Cmd+[ / Cmd+] indent in Docs and Cmd+R fills right in Sheets
    // (Google parity, see the shortcut catalogs).
    let back = MenuItem::with_id(app, BACK_ID, "Back", true, None::<&str>)?;
    let forward = MenuItem::with_id(app, FORWARD_ID, "Forward", true, None::<&str>)?;
    let reload = MenuItem::with_id(app, RELOAD_ID, "Reload", true, None::<&str>)?;
    // Page zoom takes Cmd/Ctrl+Alt: every editor route owns Cmd/Ctrl+= / - / 0
    // as DOCUMENT zoom (docs/design/document-zoom.md), and a menu accelerator
    // would win over the page. Actual Size stays without one: Cmd/Ctrl+Alt+0
    // is Docs' "Reset block to paragraph".
    let zoom_in = MenuItem::with_id(app, ZOOM_IN_ID, "Zoom In", true, Some("CmdOrCtrl+Alt+="))?;
    let zoom_out = MenuItem::with_id(app, ZOOM_OUT_ID, "Zoom Out", true, Some("CmdOrCtrl+Alt+-"))?;
    let actual_size = MenuItem::with_id(app, ACTUAL_SIZE_ID, "Actual Size", true, None::<&str>)?;
    let separators = [
        PredefinedMenuItem::separator(app)?,
        PredefinedMenuItem::separator(app)?,
    ];
    let items: [&dyn tauri::menu::IsMenuItem<R>; 7] = [
        &back,
        &forward,
        &reload,
        &separators[0],
        &zoom_in,
        &zoom_out,
        &actual_size,
    ];
    let view = menu
        .items()?
        .iter()
        .filter_map(MenuItemKind::as_submenu)
        .find(|s| s.text().is_ok_and(|t| t == "View"))
        .cloned();
    match view {
        Some(view) => {
            let has_items = !view.items()?.is_empty();
            view.insert_items(&items, 0)?;
            if has_items {
                view.insert(&separators[1], items.len())?;
            }
        }
        None => {
            let view = Submenu::with_items(app, "View", true, &items)?;
            // After File and Edit where they exist.
            let at = menu.items()?.len().min(2);
            menu.insert(&view, at)?;
        }
    }

    // Window › Minimize without its Cmd+M: Slides takes Mod+M for a new
    // slide (Google parity) and a menu accelerator wins over the page. A
    // predefined item's accelerator cannot be dropped, so it is swapped, in
    // place, for a plain item that minimizes the focused window. Every other
    // default item keeps its accelerator (Hide keeps Cmd+H; Docs' replace
    // moved to Cmd+Shift+H).
    let minimize = MenuItem::with_id(app, MINIMIZE_ID, "Minimize", true, None::<&str>)?;
    let window_menu = menu
        .items()?
        .iter()
        .filter_map(MenuItemKind::as_submenu)
        .find(|s| s.text().is_ok_and(|t| t == "Window"))
        .cloned();
    if let Some(window_menu) = &window_menu {
        replace_predefined(window_menu, |t| t == "Minimize", &minimize)?;
        // macOS: the standard last item, raising every app window.
        #[cfg(target_os = "macos")]
        window_menu.append_items(&[
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::bring_all_to_front(app, None)?,
        ])?;
    }

    // Quit (macOS app menu, "Quit Wafflebase") and Exit (Windows File menu)
    // swapped, in place, for the shell's own item, so quitting asks pages
    // with unsaved work first (`close_guard::quit`): the predefined ones end
    // the app without an event the shell can stop. Linux's default menu has
    // none; closing the last window quits there.
    for submenu in menu.items()?.iter().filter_map(MenuItemKind::as_submenu) {
        let quit_text = submenu.items()?.iter().find_map(|item| match item {
            MenuItemKind::Predefined(p) => {
                p.text().ok().filter(|t| is_quit_label(&t.replace('&', "")))
            }
            _ => None,
        });
        if let Some(text) = quit_text {
            let accelerator = cfg!(target_os = "macos").then_some("CmdOrCtrl+Q");
            let quit = MenuItem::with_id(app, QUIT_ID, text, true, accelerator)?;
            replace_predefined(submenu, is_quit_label, &quit)?;
            // One item per id: a second QUIT_ID would make menu events
            // ambiguous.
            break;
        }
    }

    // Help › Wafflebase Help, in the default Help menu (empty on macOS, where
    // AppKit adds its search field; About on Windows and Linux).
    let help = MenuItem::with_id(app, HELP_ID, "Wafflebase Help", true, None::<&str>)?;
    let help_menu = menu
        .items()?
        .iter()
        .filter_map(MenuItemKind::as_submenu)
        .find(|s| s.text().is_ok_and(|t| t == "Help"))
        .cloned();
    match help_menu {
        Some(help_menu) => help_menu.prepend(&help)?,
        None => menu.append(&Submenu::with_items(app, "Help", true, &[&help])?)?,
    }
    Ok(menu)
}

/// Swap the first predefined item in `submenu` whose label (without its
/// Windows `&` mnemonic marker) `matches` for `replacement`, in place.
#[cfg(desktop)]
fn replace_predefined<R: Runtime>(
    submenu: &Submenu<R>,
    matches: impl Fn(&str) -> bool,
    replacement: &MenuItem<R>,
) -> tauri::Result<()> {
    for (at, item) in submenu.items()?.iter().enumerate() {
        if let MenuItemKind::Predefined(predefined) = item {
            if predefined
                .text()
                .is_ok_and(|t| matches(&t.replace('&', "")))
            {
                submenu.remove(predefined)?;
                submenu.insert(replacement, at)?;
                break;
            }
        }
    }
    Ok(())
}

/// The predefined quit item's label: "Quit Wafflebase" (or "Quit") on macOS
/// and Linux, "Exit" on Windows.
#[cfg(desktop)]
fn is_quit_label(label: &str) -> bool {
    label == "Quit" || label.starts_with("Quit ") || label == "Exit"
}

/// The window the user is looking at, for menu commands that act on a page.
#[cfg(desktop)]
fn focused_window<R: Runtime>(app: &AppHandle<R>) -> Option<WebviewWindow<R>> {
    app.webview_windows()
        .into_values()
        .find(|w| w.is_focused().unwrap_or(false))
        .or_else(|| window_or_any(app, MAIN_WINDOW))
}

/// The focused window's page, when it is one on the frontend origin that
/// Copy Link and Open in Browser may hand out (`navigation::shareable_url`).
#[cfg(desktop)]
fn focused_shareable_url<R: Runtime>(app: &AppHandle<R>) -> Option<Url> {
    let current = focused_window(app)?.url().ok()?;
    let frontend = app.state::<AppState>().frontend();
    let url = navigation::shareable_url(&current, frontend.as_ref());
    if url.is_none() {
        dlog!(
            "{} is not a frontend page; nothing to share",
            log_url(&current)
        );
    }
    url
}

/// Put `text` on the system clipboard.
#[cfg(desktop)]
fn copy_text<R: Runtime>(app: &AppHandle<R>, text: &str) {
    let state = app.state::<AppState>();
    let mut clipboard = state.clipboard.lock().unwrap_or_else(|e| e.into_inner());
    if clipboard.is_none() {
        match arboard::Clipboard::new() {
            Ok(c) => *clipboard = Some(c),
            Err(e) => {
                dlog!("no clipboard: {e}");
                return;
            }
        }
    }
    if let Some(Err(e)) = clipboard.as_mut().map(|c| c.set_text(text)) {
        dlog!("could not copy the link: {e}");
    }
}

/// The native window title for a page title: the document's own name, so
/// windows opened side by side can be told apart in the Window menu, the
/// Dock and Alt+Tab.
fn window_title(page_title: &str) -> String {
    let title = page_title.trim();
    if title.is_empty() {
        "Wafflebase".to_string()
    } else {
        title.to_string()
    }
}

/// The server to open at launch: the environment override, then the saved
/// profile, then the official server. The picker is reached from the menu.
fn initial_server(store: &ServerStore) -> Url {
    if let Some(raw) = std::env::var_os(SERVER_ENV) {
        match server::parse_server_origin(&raw.to_string_lossy()) {
            Ok(url) => {
                dlog!("{SERVER_ENV} overrides the saved server");
                return url;
            }
            Err(e) => eprintln!("[wafflebase-desktop] ignoring {SERVER_ENV}: {e}"),
        }
    }
    store.load().unwrap_or_else(server::official_server)
}

// ---------------------------------------------------------------------------
// Commands, for the bundled pages only (see capabilities/local.json).

#[derive(Serialize)]
struct ServerInfo {
    origin: Option<String>,
    /// Where "Cancel" returns to: the server's sign-in page.
    start: Option<String>,
    official: bool,
}

#[tauri::command]
fn get_server(state: tauri::State<'_, AppState>) -> ServerInfo {
    dlog!("picker asked for the saved server");
    let frontend = state.frontend();
    ServerInfo {
        origin: frontend.as_ref().map(server::origin_string),
        start: frontend.as_ref().map(|u| server::start_url(u).to_string()),
        official: frontend.is_some_and(|u| u.origin() == server::official_server().origin()),
    }
}

/// What the picker shows when the user keeps the current server.
const SWITCH_CANCELLED: &str =
    "Kept the current server: a window has changes that haven't synced yet.";

/// Whether a switch from `window` may close the other windows, which belong
/// to the current server: asks those on it for unsaved work and confirms
/// once (`close_guard::confirm_discard`). Called before anything changes.
#[cfg(desktop)]
async fn others_may_close<R: Runtime>(app: &AppHandle<R>, window: &WebviewWindow<R>) -> bool {
    let others: Vec<_> = app
        .webview_windows()
        .into_values()
        .filter(|other| other.label() != window.label())
        .collect();
    close_guard::confirm_discard(app, others, &close_guard::SWITCH_SERVER).await
}

/// iOS has one window.
#[cfg(not(desktop))]
async fn others_may_close<R: Runtime>(_app: &AppHandle<R>, _window: &WebviewWindow<R>) -> bool {
    true
}

/// Points this app at `origin` and opens it in `window` once it answers.
/// The other windows were checked (`others_may_close`) and close unasked.
fn switch_server<R: Runtime>(
    app: &AppHandle<R>,
    window: &WebviewWindow<R>,
    state: &AppState,
    origin: Url,
) -> Result<String, String> {
    state.signin.cancel();
    state.set_frontend(Some(origin.clone()));
    // Other windows belong to the previous server.
    for (label, other) in app.webview_windows() {
        if label != window.label() {
            #[cfg(desktop)]
            close_guard::close_without_asking(app, &other);
            #[cfg(not(desktop))]
            let _ = other.close();
        }
    }
    let shown = server::origin_string(&origin);
    connection::open(app, window.label(), origin);
    Ok(shown)
}

/// Opens the chosen server in `window` once it answers, or the picker when
/// there is none.
fn open_current_server<R: Runtime>(app: &AppHandle<R>, window: &WebviewWindow<R>) {
    match app.state::<AppState>().frontend() {
        Some(origin) => connection::open(app, window.label(), origin),
        None => {
            let _ = window.navigate(bundled_url("index.html"));
        }
    }
}

#[tauri::command]
async fn set_server<R: Runtime>(
    app: AppHandle<R>,
    window: WebviewWindow<R>,
    state: tauri::State<'_, AppState>,
    input: String,
) -> Result<String, String> {
    let origin = server::parse_server_origin(&input).map_err(|e| e.to_string())?;
    if !others_may_close(&app, &window).await {
        return Err(SWITCH_CANCELLED.into());
    }
    state
        .store
        .save(&origin)
        .map_err(|e| format!("Could not save the server: {e}"))?;
    switch_server(&app, &window, &state, origin)
}

/// Forgets the saved server and opens the official one.
#[tauri::command]
async fn use_official_server<R: Runtime>(
    app: AppHandle<R>,
    window: WebviewWindow<R>,
    state: tauri::State<'_, AppState>,
) -> Result<String, String> {
    if !others_may_close(&app, &window).await {
        return Err(SWITCH_CANCELLED.into());
    }
    state
        .store
        .clear()
        .map_err(|e| format!("Could not reset the server: {e}"))?;
    switch_server(&app, &window, &state, server::official_server())
}

#[tauri::command]
fn login_status(state: tauri::State<'_, AppState>) -> signin::Status {
    state.signin.status()
}

#[tauri::command]
fn cancel_login<R: Runtime>(
    app: AppHandle<R>,
    window: WebviewWindow<R>,
    state: tauri::State<'_, AppState>,
) {
    // Only this window's own attempt: a stale page here must not cancel one
    // running in another window.
    state.signin.cancel_in(window.label());
    open_current_server(&app, &window);
}

/// What the unreachable-server page shows.
#[tauri::command]
fn connection_status(state: tauri::State<'_, AppState>) -> connection::Status {
    state.connection.status()
}

/// Probe the chosen server now and open it once it answers: the offline
/// page's Try again and `online` event, and the picker's Cancel. Starts the
/// backoff over.
#[tauri::command]
fn retry_connection<R: Runtime>(app: AppHandle<R>, window: WebviewWindow<R>) {
    dlog!("connection retry requested");
    open_current_server(&app, &window);
}

#[tauri::command]
fn take_handoff<R: Runtime>(
    window: WebviewWindow<R>,
    state: tauri::State<'_, AppState>,
) -> Option<signin::Handoff> {
    let handoff = state.signin.take_handoff(window.label());
    dlog!(
        "handoff page loaded (material present: {})",
        handoff.is_some()
    );
    handoff
}

/// The app menu's commands.
#[cfg(desktop)]
fn on_menu_event<R: Runtime>(app: &AppHandle<R>, event: MenuEvent) {
    let page_script = match event.id().as_ref() {
        BACK_ID => Some("history.back()"),
        FORWARD_ID => Some("history.forward()"),
        RELOAD_ID => Some("location.reload()"),
        _ => None,
    };
    let zoom = match event.id().as_ref() {
        ZOOM_IN_ID => Some(Some(zoom::Step::In)),
        ZOOM_OUT_ID => Some(Some(zoom::Step::Out)),
        ACTUAL_SIZE_ID => Some(None),
        _ => None,
    };
    if let Some(script) = page_script {
        if let Some(window) = focused_window(app) {
            let _ = window.eval(script);
        }
    } else if let Some(step) = zoom {
        if let Some(window) = focused_window(app) {
            let level = app.state::<AppState>().zoom.apply(window.label(), step);
            if let Err(e) = window.set_zoom(level) {
                dlog!("could not zoom: {e}");
            }
        }
    } else if event.id() == NEW_WINDOW_ID {
        // At the server's root, which lands where the frontend sends a fresh
        // visit (the document list, or sign-in). With no server chosen there
        // is nothing to open but the picker the main window already shows.
        match app.state::<AppState>().frontend() {
            Some(frontend) => {
                // Built off the menu callback, as `on_new_window` does:
                // creating a webview inside an event handler deadlocks on
                // Windows.
                let app = app.clone();
                let url = frontend.join("/").unwrap_or(frontend);
                tauri::async_runtime::spawn(async move { open_app_window(&app, url) });
            }
            None => focus_main(app),
        }
    } else if event.id() == tabs::NEW_TAB_ID {
        tabs::new_tab(app);
    } else if event.id() == COPY_LINK_ID {
        if let Some(url) = focused_shareable_url(app) {
            copy_text(app, url.as_str());
        }
    } else if event.id() == OPEN_IN_BROWSER_ID {
        if let Some(url) = focused_shareable_url(app) {
            open_external(app, &url);
        }
    } else if event.id() == MINIMIZE_ID {
        if let Some(window) = focused_window(app) {
            let _ = window.minimize();
        }
    } else if event.id() == CHECK_UPDATES_ID {
        update::check_from_menu(app);
    } else if event.id() == CHANGE_SERVER_ID {
        show_server_picker(app);
    } else if event.id() == SETTINGS_ID {
        open_settings(app);
    } else if event.id() == QUIT_ID {
        close_guard::quit(app);
    } else if event.id() == HELP_ID {
        if let Ok(url) = Url::parse(HELP_URL) {
            open_external(app, &url);
        }
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default();
    #[cfg(desktop)]
    let builder = builder
        // First, so a second launch hands over and exits before anything else.
        .plugin(tauri_plugin_single_instance::init(|app, _argv, _cwd| {
            focus_main(app);
        }))
        .plugin(
            tauri_plugin_window_state::Builder::default()
                .with_filter(tabs::tracks_window_state)
                .build(),
        );
    // Without its link script. That script catches every `target=_blank`
    // click, cancels it and asks over IPC to open the URL, but the
    // deployment's pages get no IPC on purpose (capabilities/local.json),
    // so the click died silently. With it off, WebKit hands the request
    // to `on_new_window`, and the navigation policy decides (§4).
    let builder = builder.plugin(
        tauri_plugin_opener::Builder::new()
            .open_js_links_on_click(false)
            .build(),
    );
    #[cfg(desktop)]
    let builder = builder
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_dialog::init());
    // The `wafflebase://` scheme (`plugins.deep-link` in tauri.ios.conf.json)
    // that sign-in returns on, since iOS has no loopback listener to return
    // to.
    #[cfg(mobile)]
    let builder = builder.plugin(tauri_plugin_deep_link::init());
    let builder = builder.invoke_handler(tauri::generate_handler![
        get_server,
        set_server,
        use_official_server,
        login_status,
        cancel_login,
        take_handoff,
        connection_status,
        retry_connection
    ]);
    #[cfg(desktop)]
    let builder = builder.menu(build_menu).on_menu_event(on_menu_event);
    builder
        .on_window_event(|window, event| {
            #[cfg(desktop)]
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                close_guard::close_requested(window, api);
            }
            if let tauri::WindowEvent::Destroyed = event {
                let state = window.state::<AppState>();
                state.connection.window_closed(window.label());
                #[cfg(desktop)]
                {
                    state.zoom.window_closed(window.label());
                    state.close_guard.window_destroyed(window.label());
                    tabs::window_destroyed(window.app_handle(), window.label());
                }
            }
        })
        .setup(|app| {
            let config_dir = app.path().app_config_dir()?;
            let store = ServerStore::new(&config_dir);
            let initial = initial_server(&store);
            app.manage(AppState {
                store,
                frontend: RwLock::new(Some(initial.clone())),
                signin: signin::SignIn::default(),
                connection: connection::Connection::default(),
                #[cfg(desktop)]
                window_seq: AtomicU32::new(1),
                #[cfg(desktop)]
                zoom: zoom::Zoom::default(),
                #[cfg(desktop)]
                clipboard: std::sync::Mutex::new(None),
                #[cfg(desktop)]
                close_guard: close_guard::CloseGuard::default(),
                #[cfg(debug_assertions)]
                smoke_signin_started: std::sync::atomic::AtomicBool::new(false),
            });
            // Sign-in's `wafflebase://auth/callback` (`mobile_signin.rs`). A
            // link that arrives with no sign-in waiting, including the one
            // that relaunches an app iOS terminated mid-sign-in (the nonce
            // and verifier died with it), is dropped, so the launch URL
            // (`get_current`) is not read.
            #[cfg(mobile)]
            {
                use tauri_plugin_deep_link::DeepLinkExt;
                let handle = app.handle().clone();
                app.deep_link().on_open_url(move |event| {
                    for url in event.urls() {
                        signin::deliver_link(&handle, &url);
                    }
                });
            }
            // Before launch finishes, so the tap that launched the app
            // reaches the notification center's delegate (push.rs).
            #[cfg(target_os = "ios")]
            push::install(app.handle());
            // Before the main window: it restores the saved windows.
            #[cfg(desktop)]
            tabs::init(app.handle());
            // Builds the main window once the server answers (or with the
            // unreachable-server page if it does not); on iOS at once, on
            // the launch page (`connection::launch`).
            connection::launch(app.handle(), MAIN_WINDOW, initial);
            #[cfg(desktop)]
            {
                app.manage(update::Updates::default());
                update::start(app.handle());
            }
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building the Wafflebase desktop app")
        .run(|_app, _event| {
            // A downloaded update installs on every way out: Quit
            // (`app.exit`), the last window closing (Windows, Linux) and
            // macOS's `terminate:` (Dock › Quit, logout), which reaches only
            // this event.
            #[cfg(desktop)]
            if let tauri::RunEvent::Exit = _event {
                tabs::app_exiting(_app);
                update::install_pending_at_exit(_app);
            }
            // macOS apps stay running with no window open, and the Dock icon
            // reopens one. `code` is `None` only for the last window closing:
            // Quit exits through `app.exit(0)` (`Some(0)`), and a restart
            // cannot be prevented.
            #[cfg(target_os = "macos")]
            match _event {
                tauri::RunEvent::ExitRequested {
                    code: None, api, ..
                } => api.prevent_exit(),
                tauri::RunEvent::Reopen {
                    has_visible_windows: false,
                    ..
                } => focus_main(_app),
                _ => {}
            }
        });
}

#[cfg(test)]
mod tests {
    /// The bundled pages hold IPC, so no other page may frame them.
    #[test]
    fn bundled_pages_cannot_be_framed() {
        let conf: serde_json::Value =
            serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        let csp = conf["app"]["security"]["csp"].as_str().unwrap();
        assert!(
            csp.split(';').any(|d| d.trim() == "frame-ancestors 'none'"),
            "{csp}"
        );
    }

    /// The update endpoint is compiled in, so a wrong one strands every
    /// install. The app ships in the same GitHub release as the server, so
    /// the repository's "Latest" release carries its `latest.json`; a
    /// prerelease is never "Latest" and so never offered.
    #[test]
    fn update_endpoint_is_the_latest_release() {
        let conf: serde_json::Value =
            serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        let updater = &conf["plugins"]["updater"];
        let endpoints = updater["endpoints"].as_array().unwrap();
        assert_eq!(endpoints.len(), 1, "{endpoints:?}");
        let endpoint = endpoints[0].as_str().unwrap();
        assert!(endpoint.starts_with("https://"), "{endpoint}");
        assert!(
            endpoint
                == "https://github.com/wafflebase/wafflebase/releases/latest/download/latest.json",
            "{endpoint}"
        );
        assert!(updater.get("dangerousInsecureTransportProtocol").is_none());
        assert!(!updater["pubkey"].as_str().unwrap().is_empty());
        // On in the release overlay only, so a local `tauri build` needs no
        // updater key; without it a release would have no `.sig` to ship.
        assert!(conf["bundle"].get("createUpdaterArtifacts").is_none());
        let release: serde_json::Value =
            serde_json::from_str(include_str!("../tauri.release.conf.json")).unwrap();
        assert_eq!(release["bundle"]["createUpdaterArtifacts"], true);
    }

    #[test]
    fn the_desktop_marker_names_the_app_version_and_platform() {
        let script = super::desktop_marker_script("0.6.18", "ios", true);
        assert!(script.contains("__WAFFLEBASE_DESKTOP__"), "{script}");
        assert!(script.contains("version: \"0.6.18\""), "{script}");
        assert!(script.contains("platform: \"ios\""), "{script}");
        assert!(script.contains("launchScreen: true"), "{script}");
        // Every shell from this one reports downloads to the page.
        assert!(script.contains("downloadEvents: true"), "{script}");
        // Without the launch screen behind the webview the field is absent,
        // so the frontend keeps its own opaque splash.
        let script = super::desktop_marker_script("0.6.18", "macos", false);
        assert!(!script.contains("launchScreen"), "{script}");
        assert!(script.contains("downloadEvents: true"), "{script}");
        assert!(script.ends_with("}) });"), "{script}");
        // Only iOS builds put the launch screen behind the webview
        // (`configure_ios_webview`).
        assert_eq!(super::LAUNCH_SCREEN_BEHIND_WEBVIEW, cfg!(target_os = "ios"));
        // The frontend keys iOS-only UI off `platform === "ios"`, and the
        // contract names exactly these four.
        assert!(["ios", "macos", "windows", "linux"].contains(&super::PLATFORM));
        assert_eq!(super::PLATFORM == "ios", cfg!(target_os = "ios"));
        assert_eq!(super::PLATFORM == "macos", cfg!(target_os = "macos"));
        assert_eq!(super::PLATFORM == "windows", cfg!(windows));
    }

    #[test]
    fn window_title_follows_the_page() {
        assert_eq!(
            super::window_title("Q3 budget — Wafflebase"),
            "Q3 budget — Wafflebase"
        );
        assert_eq!(super::window_title("  "), "Wafflebase");
        assert_eq!(super::window_title(""), "Wafflebase");
    }

    /// Settings… opens the frontend's `/settings` only from a page on the
    /// frontend (`settings_action` decides the rest).
    #[cfg(desktop)]
    #[test]
    fn settings_opens_only_from_a_frontend_page() {
        use url::Url;
        let frontend = Url::parse("https://app.example.com").unwrap();
        let on = |current: &str| {
            super::settings_url(&Url::parse(current).unwrap(), Some(&frontend))
                .map(|u| u.to_string())
        };
        assert_eq!(
            on("https://app.example.com/w/abc/d/123?tab=2#x").as_deref(),
            Some("https://app.example.com/settings")
        );
        assert_eq!(
            on("https://app.example.com/settings").as_deref(),
            Some("https://app.example.com/settings")
        );
        // The bundled picker and unreachable-server pages.
        assert_eq!(
            super::settings_url(&super::bundled_url("index.html"), Some(&frontend)),
            None
        );
        assert_eq!(
            super::settings_url(
                &super::bundled_url(super::connection::OFFLINE_PAGE),
                Some(&frontend)
            ),
            None
        );
        // Another origin, another port, and no server at all.
        assert_eq!(on("https://other.example.com/"), None);
        assert_eq!(on("https://app.example.com:8443/"), None);
        let current = Url::parse("https://app.example.com/").unwrap();
        assert_eq!(super::settings_url(&current, None), None);
    }

    /// On a bundled page for a chosen server (connecting, sign-in, handoff,
    /// offline, the picker) Settings… only raises the window: it never
    /// cancels a sign-in or the connection. The picker only without a server.
    #[cfg(desktop)]
    #[test]
    fn settings_never_leaves_a_bundled_page_for_a_chosen_server() {
        use super::SettingsAction;
        use url::Url;
        let frontend = Url::parse("https://app.example.com").unwrap();
        let page = Url::parse("https://app.example.com/d/1").unwrap();
        assert_eq!(
            super::settings_action(Some(&page), Some(&frontend)),
            SettingsAction::Route(Url::parse("https://app.example.com/settings").unwrap())
        );
        for bundled in [
            "index.html",
            "signin.html",
            "handoff.html",
            super::connection::OFFLINE_PAGE,
        ] {
            let current = super::bundled_url(bundled);
            assert_eq!(
                super::settings_action(Some(&current), Some(&frontend)),
                SettingsAction::Raise,
                "{bundled}"
            );
        }
        // Already on the settings page: no route change, so no prompt.
        let settings = Url::parse("https://app.example.com/settings").unwrap();
        assert_eq!(
            super::settings_action(Some(&settings), Some(&frontend)),
            SettingsAction::Raise
        );
        assert_eq!(
            super::settings_action(None, Some(&frontend)),
            SettingsAction::Raise
        );
        let picker = super::bundled_url("index.html");
        assert_eq!(
            super::settings_action(Some(&picker), None),
            SettingsAction::Picker
        );
        assert_eq!(super::settings_action(None, None), SettingsAction::Picker);
    }

    #[cfg(desktop)]
    #[test]
    fn settings_is_a_client_side_route_change() {
        let url = url::Url::parse("https://app.example.com/settings").unwrap();
        let script = super::client_route_script(&url);
        assert!(script.contains("var to = \"/settings\";"), "{script}");
        assert!(script.contains("history.pushState("), "{script}");
        assert!(script.contains("new PopStateEvent('popstate'"), "{script}");
        assert!(script.contains("location.assign(to)"), "{script}");
        // Never the origin: the page routes within itself.
        assert!(!script.contains("app.example.com"), "{script}");
    }

    #[cfg(desktop)]
    #[test]
    fn only_the_predefined_quit_items_are_swapped() {
        for quit in ["Quit", "Quit Wafflebase", "Exit"] {
            assert!(super::is_quit_label(quit), "{quit}");
        }
        for other in [
            "Quitter",
            "Close Window",
            "Hide Wafflebase",
            "Exit Full Screen",
            "",
        ] {
            assert!(!super::is_quit_label(other), "{other}");
        }
    }

    #[cfg(desktop)]
    #[test]
    fn help_opens_the_official_user_guide() {
        let url = url::Url::parse(super::HELP_URL).unwrap();
        assert_eq!(url.scheme(), "https");
        assert_eq!(url.host_str(), Some("wafflebase.io"));
        // The documentation site's VitePress `base`.
        assert_eq!(url.path(), "/docs/");
    }

    /// iOS sign-in returns on `wafflebase://auth/callback`, a custom scheme
    /// and never a universal link: a self-hosted server cannot serve an
    /// `apple-app-site-association` for this app's id. The deep-link plugin
    /// writes this into the Info.plist's `CFBundleURLTypes` on every build.
    #[test]
    fn the_ios_app_registers_only_the_wafflebase_scheme() {
        let conf: serde_json::Value =
            serde_json::from_str(include_str!("../tauri.ios.conf.json")).unwrap();
        let mobile = conf["plugins"]["deep-link"]["mobile"].as_array().unwrap();
        assert_eq!(
            mobile,
            &[serde_json::json!({ "scheme": ["wafflebase"], "appLink": false })],
            "{mobile:?}"
        );
        let plist = include_str!("../gen/apple/wafflebase-desktop_iOS/Info.plist");
        assert!(
            plist.contains("<string>wafflebase</string>"),
            "Info.plist is stale; a `tauri ios build` rewrites it"
        );
    }

    /// The iOS app is its own App Store product, `io.wafflebase.app`; the
    /// desktop app keeps `io.wafflebase.desktop`, which its installs' config
    /// directory and signed updates are keyed on. The CLI merges the iOS
    /// override over `tauri.conf.json`, but Xcode builds from the generated
    /// project, so the project carries the same id.
    #[test]
    fn the_ios_app_has_its_own_bundle_id() {
        let conf: serde_json::Value =
            serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        assert_eq!(conf["identifier"], "io.wafflebase.desktop");
        let release: serde_json::Value =
            serde_json::from_str(include_str!("../tauri.release.conf.json")).unwrap();
        assert!(release.get("identifier").is_none());
        let ios: serde_json::Value =
            serde_json::from_str(include_str!("../tauri.ios.conf.json")).unwrap();
        assert_eq!(ios["identifier"], "io.wafflebase.app");

        // A Windows checkout gives these files CRLF line endings.
        let project = include_str!("../gen/apple/project.yml").replace("\r\n", "\n");
        assert!(project.contains("bundleIdPrefix: io.wafflebase.app\n"));
        assert!(project.contains("PRODUCT_BUNDLE_IDENTIFIER: io.wafflebase.app\n"));
        let pbxproj = include_str!("../gen/apple/wafflebase-desktop.xcodeproj/project.pbxproj");
        assert_eq!(
            pbxproj
                .matches("PRODUCT_BUNDLE_IDENTIFIER = io.wafflebase.app;")
                .count(),
            2,
            "debug and release"
        );
        assert!(!pbxproj.contains("io.wafflebase.desktop"));
        // The plist follows the build setting, the URL type's name included.
        let plist = include_str!("../gen/apple/wafflebase-desktop_iOS/Info.plist");
        assert!(plist.contains("<string>$(PRODUCT_BUNDLE_IDENTIFIER)</string>"));
        assert!(plist.contains("<string>$(PRODUCT_BUNDLE_IDENTIFIER).wafflebase</string>"));
    }

    /// App Store Connect requires a privacy manifest in the app bundle. It
    /// declares no tracking, and the one required-reason API category the
    /// binary links: `stat`/`fstat`/`lstat` from Rust's `std::fs`, on files in
    /// the app's own container (`C617.1`). See the README's iOS section.
    ///
    /// The collected data types are the official server's (ios-app-store.md
    /// §3) and must match the App Store Connect privacy labels: chat and
    /// direct messages are EmailsOrTextMessages, the APNs token stored per
    /// user for push is DeviceID.
    #[test]
    fn the_ios_app_ships_a_privacy_manifest() {
        let pbxproj = include_str!("../gen/apple/wafflebase-desktop.xcodeproj/project.pbxproj");
        assert!(pbxproj.contains("/* PrivacyInfo.xcprivacy in Resources */,"));
        let manifest = include_str!("../gen/apple/wafflebase-desktop_iOS/PrivacyInfo.xcprivacy");
        let compact: String = manifest.split_whitespace().collect();
        assert!(compact.contains("<key>NSPrivacyTracking</key><false/>"));
        assert!(compact.contains("<key>NSPrivacyTrackingDomains</key><array/>"));
        assert!(compact.contains(
            "<string>NSPrivacyAccessedAPICategoryFileTimestamp</string>\
             <key>NSPrivacyAccessedAPITypeReasons</key><array><string>C617.1</string></array>"
        ));
        assert!(!compact.contains("NSPrivacyCollectedDataTypeTracking</key><true/>"));

        let declared = |kind: &str, linked: bool, purpose: &str| {
            format!(
                "<key>NSPrivacyCollectedDataType</key>\
                 <string>NSPrivacyCollectedDataType{kind}</string>\
                 <key>NSPrivacyCollectedDataTypeLinked</key><{linked}/>\
                 <key>NSPrivacyCollectedDataTypeTracking</key><false/>\
                 <key>NSPrivacyCollectedDataTypePurposes</key>\
                 <array><string>NSPrivacyCollectedDataTypePurpose{purpose}</string></array>"
            )
        };
        let expected = [
            ("EmailAddress", true, "AppFunctionality"),
            ("Name", true, "AppFunctionality"),
            ("UserID", true, "AppFunctionality"),
            ("PhotosorVideos", true, "AppFunctionality"),
            ("OtherUserContent", true, "AppFunctionality"),
            ("EmailsOrTextMessages", true, "AppFunctionality"),
            ("DeviceID", true, "AppFunctionality"),
            ("ProductInteraction", false, "Analytics"),
            ("CrashData", false, "AppFunctionality"),
            ("PerformanceData", false, "AppFunctionality"),
        ];
        for (kind, linked, purpose) in expected {
            assert!(
                compact.contains(&declared(kind, linked, purpose)),
                "{kind} is missing or declared differently"
            );
        }
        assert_eq!(
            compact
                .matches("<key>NSPrivacyCollectedDataType</key>")
                .count(),
            expected.len(),
            "a collected data type is declared but not pinned here"
        );
    }

    /// The app's only encryption is the OS's TLS (`reqwest` with
    /// `native-tls`, which is Security.framework on iOS, and WebKit), which is
    /// exempt from export documentation. Declaring it in `Info.plist` stops
    /// App Store Connect asking on every build. `tauri ios build` reruns
    /// XcodeGen, which rewrites the plist from `project.yml`, so both carry
    /// it.
    #[test]
    fn the_ios_app_declares_exempt_encryption() {
        let plist: String = include_str!("../gen/apple/wafflebase-desktop_iOS/Info.plist")
            .split_whitespace()
            .collect();
        assert!(plist.contains("<key>ITSAppUsesNonExemptEncryption</key><false/>"));
        let project = include_str!("../gen/apple/project.yml").replace("\r\n", "\n");
        assert!(project.contains("\n        ITSAppUsesNonExemptEncryption: false\n"));
    }

    /// Downloads land in the app's `Documents` on iOS (`download_folder`),
    /// which the Files app shows only when `Info.plist` shares it. XcodeGen
    /// rewrites the plist from `project.yml`, so both carry the keys.
    #[test]
    fn the_ios_app_shows_its_downloads_in_files() {
        let plist: String = include_str!("../gen/apple/wafflebase-desktop_iOS/Info.plist")
            .split_whitespace()
            .collect();
        let project = include_str!("../gen/apple/project.yml").replace("\r\n", "\n");
        for key in ["UIFileSharingEnabled", "LSSupportsOpeningDocumentsInPlace"] {
            assert!(plist.contains(&format!("<key>{key}</key><true/>")), "{key}");
            assert!(
                project.contains(&format!("\n        {key}: true\n")),
                "{key}"
            );
        }
    }

    /// `CFBundleVersion` is a plain integer counter, bumped for every App
    /// Store Connect upload, not the app version with `--build-number`
    /// appended (`0.6.21.N` has more than the three integers Apple allows).
    /// The CLI writes the config's value into `Info.plist`, and XcodeGen
    /// writes `project.yml`'s, so all three agree and a build changes none.
    #[test]
    fn the_ios_build_number_is_an_integer_counter() {
        let conf: serde_json::Value =
            serde_json::from_str(include_str!("../tauri.ios.conf.json")).unwrap();
        let build = conf["bundle"]["iOS"]["bundleVersion"].as_str().unwrap();
        assert!(
            !build.is_empty() && build.bytes().all(|b| b.is_ascii_digit()),
            "{build:?} is not a plain integer"
        );
        assert!(
            build.parse::<u32>().unwrap() >= 2,
            "0.6.21 was already uploaded"
        );
        let plist: String = include_str!("../gen/apple/wafflebase-desktop_iOS/Info.plist")
            .split_whitespace()
            .collect();
        assert!(plist.contains(&format!(
            "<key>CFBundleVersion</key><string>{build}</string>"
        )));
        let project = include_str!("../gen/apple/project.yml").replace("\r\n", "\n");
        assert!(project.contains(&format!("\n        CFBundleVersion: \"{build}\"\n")));
    }

    /// App Store Connect rejects an extension whose version strings differ
    /// from its app's, and nothing copies the app's into the share
    /// extension's: a release bumps both blocks of `project.yml` (and its
    /// generated `ShareExtension/Info.plist`) by hand.
    #[test]
    fn the_share_extension_versions_follow_the_app() {
        let conf: serde_json::Value =
            serde_json::from_str(include_str!("../tauri.ios.conf.json")).unwrap();
        let build = conf["bundle"]["iOS"]["bundleVersion"].as_str().unwrap();
        let package: serde_json::Value =
            serde_json::from_str(include_str!("../../package.json")).unwrap();
        let version = package["version"].as_str().unwrap();

        let project = include_str!("../gen/apple/project.yml").replace("\r\n", "\n");
        let values = |key: &str| -> Vec<String> {
            project
                .lines()
                .filter_map(|line| line.trim().strip_prefix(key))
                .map(|v| v.trim().trim_matches('"').to_owned())
                .collect()
        };
        assert_eq!(values("CFBundleVersion:"), vec![build; 2]);
        assert_eq!(values("CFBundleShortVersionString:"), vec![version; 2]);

        let plist: String = include_str!("../gen/apple/ShareExtension/Info.plist")
            .split_whitespace()
            .collect();
        assert!(plist.contains(&format!(
            "<key>CFBundleVersion</key><string>{build}</string>"
        )));
        assert!(plist.contains(&format!(
            "<key>CFBundleShortVersionString</key><string>{version}</string>"
        )));
    }

    /// `tauri ios build` signs with the configured team, so a release build
    /// needs no `APPLE_DEVELOPMENT_TEAM`; the CLI writes it into the project.
    #[test]
    fn the_ios_app_signs_with_the_wafflebase_team() {
        let conf: serde_json::Value =
            serde_json::from_str(include_str!("../tauri.ios.conf.json")).unwrap();
        assert_eq!(conf["bundle"]["iOS"]["developmentTeam"], "WRGGVTC2RN");
        let pbxproj = include_str!("../gen/apple/wafflebase-desktop.xcodeproj/project.pbxproj");
        assert_eq!(
            pbxproj
                .matches("DEVELOPMENT_TEAM = \"WRGGVTC2RN\";")
                .count(),
            2,
            "debug and release"
        );
    }

    /// The backend refuses a mobile start that sends no `Sec-Fetch-Site`
    /// (`refusedFetchSite`), which only holds while the app needs a WebKit
    /// that always sends it: iOS 16.4. The Xcode project keeps its own copy
    /// of the floor, so all three must agree.
    #[test]
    fn the_ios_app_needs_ios_16_4() {
        let conf: serde_json::Value =
            serde_json::from_str(include_str!("../tauri.ios.conf.json")).unwrap();
        assert_eq!(conf["bundle"]["iOS"]["minimumSystemVersion"], "16.4");
        assert!(include_str!("../gen/apple/project.yml").contains("iOS: 16.4"));
        let pbxproj = include_str!("../gen/apple/wafflebase-desktop.xcodeproj/project.pbxproj");
        assert!(!pbxproj.contains("IPHONEOS_DEPLOYMENT_TARGET = 15"));
        assert!(pbxproj.contains("IPHONEOS_DEPLOYMENT_TARGET = 16.4;"));
    }

    /// The webview is painted in the colour set the launch screen is drawn
    /// on, looked up by name at run time, so a renamed or recoloured set
    /// would only show as a seam on a cold start.
    #[test]
    fn the_webview_background_is_the_launch_screens() {
        assert_eq!(super::LAUNCH_BACKGROUND, "LaunchBackground");
        let set: serde_json::Value = serde_json::from_str(include_str!(
            "../gen/apple/Assets.xcassets/LaunchBackground.colorset/Contents.json"
        ))
        .unwrap();
        let mut colors: Vec<(String, String)> = set["colors"]
            .as_array()
            .unwrap()
            .iter()
            .map(|entry| {
                let appearance = entry["appearances"][0]["value"]
                    .as_str()
                    .unwrap_or("any")
                    .to_string();
                let c = &entry["color"]["components"];
                let hex: String = ["red", "green", "blue"]
                    .iter()
                    .map(|k| c[k].as_str().unwrap().trim_start_matches("0x").to_string())
                    .collect();
                (appearance, hex.to_uppercase())
            })
            .collect();
        colors.sort();
        assert_eq!(
            colors,
            [
                ("any".to_string(), "FFFFFF".to_string()),
                ("dark".to_string(), "09090B".to_string())
            ]
        );
        // `launch` opens the window on this page, which must stay bundled
        // (and so allowed by the navigation policy).
        assert!(super::navigation::is_bundled(&super::bundled_url(
            super::connection::OFFLINE_PAGE
        )));
    }

    /// The view behind the webview is the launch storyboard itself, loaded
    /// by the name `Info.plist` gives it (the constant is the fallback), so
    /// it is the launch screen whatever that is designed to show.
    #[test]
    fn the_view_behind_the_webview_is_the_launch_storyboard() {
        assert_eq!(super::LAUNCH_STORYBOARD, "LaunchScreen");
        let plist: String = include_str!("../gen/apple/wafflebase-desktop_iOS/Info.plist")
            .split_whitespace()
            .collect();
        assert!(plist.contains(&format!(
            "<key>UILaunchStoryboardName</key><string>{}</string>",
            super::LAUNCH_STORYBOARD
        )));
        let project = include_str!("../gen/apple/project.yml").replace("\r\n", "\n");
        assert!(project.contains(&format!(
            "UILaunchStoryboardName: {}\n",
            super::LAUNCH_STORYBOARD
        )));
        // Its view is what is loaded.
        let storyboard = include_str!("../gen/apple/LaunchScreen.storyboard");
        assert!(storyboard.contains("initialViewController="));
    }

    /// The deployment's origin gets no capability.
    #[test]
    fn no_capability_is_granted_to_a_remote_origin() {
        let cap: serde_json::Value =
            serde_json::from_str(include_str!("../capabilities/local.json")).unwrap();
        assert!(cap.get("remote").is_none(), "{cap}");
    }
}
