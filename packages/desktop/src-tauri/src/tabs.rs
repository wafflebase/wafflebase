//! Native window tabs (macOS) and the windows and tabs a relaunch restores.
//!
//! **Tabs.** Every window carries the same tabbing identifier
//! (`TABBING_ID`, set in `build_window`), which keeps AppKit's automatic
//! window tabbing on: View › Show Tab Bar, Window › Merge All Windows, and
//! dragging a tab out or in all work as in any document app. File › New Tab
//! (Cmd/Ctrl+T), the tab bar's "+" button and a link that asks for a new app
//! window open a tab of the window they came from: the new window is built
//! hidden (`prepare`), joined to that window's tab group with
//! `addTabbedWindow:ordered:` on the main thread (`built`) and only then
//! shown, so it never flashes as a separate window. Elsewhere, where there
//! are no native tabs, the same commands open a window.
//!
//! **Restore.** The open windows are written to `session.json` in the app's
//! config folder whenever they change (a page loads or retitles itself, as
//! client-side routing does; a window opens or closes) and when the app
//! exits, so the file is current however the app ends: per window
//! (tab group), its tabs' URLs in order and the selected tab. Only frontend
//! pages on a route that carries no capability are kept (`session_url`):
//! never a bundled page, never a share, invite or template link, and never a
//! query string, fragment or userinfo (`?token=`, `?code=`, `user:pass@`),
//! so the file holds no secret. A save that would leave no window (the last
//! one closed, or a quit with none open) keeps the file as it is
//! (`should_save`), so closing every window and quitting reopens the last
//! windows, as a browser does. The
//! first time the main window shows a page a session may hold
//! (`restore_ready`), the saved windows come back: the main window takes the
//! first tab, the rest open as tabs and windows. If the main window closed
//! before that (during sign-in, with another window left), the first
//! surviving window to show such a page takes its place. A launch that lands on
//! `/login` waits until sign-in reaches such a page. A file saved for another server, a corrupt one or one
//! of another version is ignored, and at most `MAX_RESTORED_TABS` tabs come
//! back. Until the restore has run, nothing overwrites the file, so a launch
//! that never reaches the server (offline, a quit at the picker) keeps it.

use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager, Runtime, WebviewUrl, WebviewWindow, WebviewWindowBuilder};
use url::Url;

use crate::{dlog, navigation, AppState, MAIN_WINDOW};

/// The tabbing identifier every app window shares, so any two can be tabs
/// of one window.
#[cfg(target_os = "macos")]
pub const TABBING_ID: &str = "io.wafflebase.document";

/// File › New Tab.
pub const NEW_TAB_ID: &str = "new-tab";

/// The saved windows, in the app's config folder.
const SESSION_FILE: &str = "session.json";

/// The format of `session.json`. A file of any other version is ignored.
const SESSION_VERSION: u32 = 1;

/// The most tabs a relaunch reopens, across all windows: a session that grew
/// past it is cut, not refused.
pub const MAX_RESTORED_TABS: usize = 20;

// ---------------------------------------------------------------------------
// Pure logic: what is saved and what comes back.

/// What `session.json` holds.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Session {
    pub version: u32,
    /// The frontend origin the tabs belong to.
    pub server: String,
    /// One per window (tab group): the main window's first, then the others
    /// in the order they were opened. Which was frontmost is not kept.
    pub groups: Vec<Group>,
}

/// One window: its tabs' URLs, in tab-bar order, and the selected one.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Group {
    pub tabs: Vec<String>,
    #[serde(default)]
    pub selected: usize,
}

/// An open window as the snapshot sees it.
#[derive(Debug, Clone)]
pub struct OpenWindow {
    pub label: String,
    pub url: Option<Url>,
    /// The labels of the window's tab group in tab-bar order, itself
    /// included. Empty, or without the window, for an untabbed window.
    pub tabs: Vec<String>,
    /// The selected tab of its group.
    pub selected: Option<String>,
}

/// Whether `label` is one of the numbered windows `open_tab` and
/// `open_app_window` make (`window-<n>`).
pub fn is_sequential_label(label: &str) -> bool {
    label
        .strip_prefix("window-")
        .is_some_and(|n| !n.is_empty() && n.bytes().all(|b| b.is_ascii_digit()))
}

/// Whether the window-state plugin saves and restores window `label`'s
/// frame. Not for the numbered windows: their numbers restart every launch,
/// so a saved `window-3` frame would land on whatever window gets that
/// number next, and a restored tab takes its group's frame anyway.
pub fn tracks_window_state(label: &str) -> bool {
    !is_sequential_label(label)
}

/// Windows in the order they are saved: the main window first, then the
/// numbered ones by number, then anything else by name.
fn label_order(label: &str) -> (u8, u64, &str) {
    if label == MAIN_WINDOW {
        (0, 0, label)
    } else if is_sequential_label(label) {
        let n = label["window-".len()..].parse().unwrap_or(u64::MAX);
        (1, n, label)
    } else {
        (2, 0, label)
    }
}

/// Keep at most `max` tabs in total, in order, dropping groups left empty.
fn cap_tabs(groups: Vec<Group>, max: usize) -> Vec<Group> {
    let mut left = max;
    let mut capped = Vec::new();
    for mut group in groups {
        if left == 0 {
            break;
        }
        group.tabs.truncate(left);
        left -= group.tabs.len();
        if group.selected >= group.tabs.len() {
            group.selected = 0;
        }
        if !group.tabs.is_empty() {
            capped.push(group);
        }
    }
    capped
}

/// Frontend routes a relaunch may reopen: none carries a capability in its
/// path. Everything else (`/shared/:token`, `/invite/:token`, `/t/:id`,
/// `/r/:publicId`, `/oauth/consent`, `/login`, ...) is left out.
const SESSION_EXACT_PATHS: &[&str] = &["/", "/documents", "/settings", "/templates"];
const SESSION_PATH_PREFIXES: &[&str] = &["/w/", "/d/", "/s/", "/p/", "/n/", "/b/", "/f/", "/q/"];

/// `url` as `session.json` may hold it: a frontend page on an allowed route,
/// without its query string, fragment and userinfo; `None` for anything
/// else.
pub fn session_url(url: &Url, frontend: &Url) -> Option<Url> {
    let mut url = navigation::shareable_url(url, Some(frontend))?;
    let path = url.path();
    let allowed = SESSION_EXACT_PATHS.contains(&path)
        || SESSION_PATH_PREFIXES
            .iter()
            .any(|prefix| path.len() > prefix.len() && path.starts_with(prefix));
    if !allowed {
        return None;
    }
    url.set_query(None);
    url.set_fragment(None);
    // `https://user:pass@host/...` is still the frontend's origin, but its
    // credentials must not reach the file.
    url.set_username("").ok()?;
    url.set_password(None).ok()?;
    Some(url)
}

/// Whether `session` should replace what `session.json` holds. A session
/// with no window is never written: it is what closing the last window (or
/// quitting with none open) produces, and writing it would wipe the windows
/// a relaunch is meant to bring back.
pub fn should_save(session: &Session) -> bool {
    !session.groups.is_empty()
}

/// The session to save for `windows` on `frontend`: one group per tab
/// group, holding the tabs that show a frontend page.
pub fn session_from_windows(frontend: &Url, windows: &[OpenWindow]) -> Session {
    let urls: HashMap<&str, Option<Url>> = windows
        .iter()
        .map(|w| {
            let url = w.url.as_ref().and_then(|u| session_url(u, frontend));
            (w.label.as_str(), url)
        })
        .collect();
    let mut sorted: Vec<&OpenWindow> = windows.iter().collect();
    sorted.sort_by(|a, b| label_order(&a.label).cmp(&label_order(&b.label)));

    let mut seen: HashSet<&str> = HashSet::new();
    let mut groups = Vec::new();
    for window in sorted {
        if seen.contains(window.label.as_str()) {
            continue;
        }
        let members: Vec<&str> = if window.tabs.contains(&window.label) {
            window.tabs.iter().map(String::as_str).collect()
        } else {
            vec![window.label.as_str()]
        };
        let mut group = Group {
            tabs: Vec::new(),
            selected: 0,
        };
        for member in members {
            if !urls.contains_key(member) || !seen.insert(member) {
                continue;
            }
            if let Some(Some(url)) = urls.get(member) {
                if window.selected.as_deref() == Some(member) {
                    group.selected = group.tabs.len();
                }
                group.tabs.push(url.to_string());
            }
        }
        if !group.tabs.is_empty() {
            groups.push(group);
        }
    }
    Session {
        version: SESSION_VERSION,
        server: frontend.origin().ascii_serialization(),
        groups: cap_tabs(groups, MAX_RESTORED_TABS),
    }
}

/// `session.json`'s contents, or `None` when they are not a session.
pub fn parse_session(text: &str) -> Option<Session> {
    serde_json::from_str(text).ok()
}

/// The groups of `session` to reopen on `frontend`: none when it was saved
/// for another server or in another format, and only frontend pages, at
/// most `MAX_RESTORED_TABS` of them.
pub fn restorable(session: &Session, frontend: &Url) -> Vec<Group> {
    if session.version != SESSION_VERSION
        || session.server != frontend.origin().ascii_serialization()
    {
        return Vec::new();
    }
    let groups = session
        .groups
        .iter()
        .map(|group| {
            let mut kept = Group {
                tabs: Vec::new(),
                selected: 0,
            };
            for (i, raw) in group.tabs.iter().enumerate() {
                let Some(url) = Url::parse(raw).ok().and_then(|u| session_url(&u, frontend)) else {
                    continue;
                };
                if i == group.selected {
                    kept.selected = kept.tabs.len();
                }
                kept.tabs.push(url.to_string());
            }
            kept
        })
        .collect();
    cap_tabs(groups, MAX_RESTORED_TABS)
}

/// Whether the saved windows may come back now that window `label` shows
/// `url`: only once the main window is on a page a session may hold, or,
/// when the main window is gone (`main_open` false: closed during sign-in
/// with another window left), once any window is. On `/login`, the server
/// picker or an error page the restore waits, so reopened tabs do not all
/// bounce to the sign-in page.
pub fn restore_ready(label: &str, url: Option<&Url>, frontend: &Url, main_open: bool) -> bool {
    (label == MAIN_WINDOW || !main_open) && url.is_some_and(|u| session_url(u, frontend).is_some())
}

/// Whether the main window, showing `live`, must be sent to `saved` to
/// restore its tab: not when only the query string or fragment differ.
pub fn needs_navigation(live: Option<&Url>, saved: &Url, frontend: &Url) -> bool {
    live.and_then(|u| session_url(u, frontend)).as_ref() != Some(saved)
}

/// The window to select in a restored group: `opened` holds, per saved
/// tab, the label of the window it opened in (`None` when it failed), and
/// `selected` indexes the saved tabs. Falls back to the first opened tab.
pub fn selected_label(opened: &[Option<String>], selected: usize) -> Option<&str> {
    opened
        .get(selected)
        .and_then(Option::as_deref)
        .or_else(|| opened.iter().find_map(Option::as_deref))
}

// ---------------------------------------------------------------------------
// The app's side.

/// The tabs' state, managed by the app (`init`).
pub struct Tabs {
    /// Windows being built as a tab: new label → the window to join.
    pending: Mutex<HashMap<String, String>>,
    /// The saved session, until the restore has run.
    restore: Mutex<Option<Session>>,
    /// Set when the restore starts, so it runs once.
    restoring: AtomicBool,
    /// What was last written, so an unchanged session is not rewritten.
    last_saved: Mutex<Option<Session>>,
    file: Option<PathBuf>,
    /// Set once the app has saved at exit; later closes save nothing.
    exited: Mutex<bool>,
}

/// Load the saved session and register the tab bar's "+" action. Called
/// from `setup`.
pub fn init<R: Runtime>(app: &AppHandle<R>) {
    let file = match app.path().app_config_dir() {
        Ok(dir) => Some(dir.join(SESSION_FILE)),
        Err(e) => {
            dlog!("no config folder ({e}); windows will not be restored");
            None
        }
    };
    let restore = file.as_deref().and_then(read_session);
    app.manage(Tabs {
        pending: Mutex::new(HashMap::new()),
        restore: Mutex::new(restore),
        restoring: AtomicBool::new(false),
        last_saved: Mutex::new(None),
        file,
        exited: Mutex::new(false),
    });
    #[cfg(target_os = "macos")]
    {
        let handle = app.clone();
        macos::set_new_tab_action(Box::new(move || new_tab(&handle)));
    }
}

fn read_session(path: &Path) -> Option<Session> {
    let text = std::fs::read_to_string(path).ok()?;
    let session = parse_session(&text);
    if session.is_none() {
        dlog!("ignoring an unreadable {SESSION_FILE}");
    }
    session
}

fn write_session(path: &Path, session: &Session) -> std::io::Result<()> {
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir)?;
    }
    let json = serde_json::to_vec_pretty(session).map_err(std::io::Error::other)?;
    // Written aside and renamed over, so a crash mid-write leaves the old file.
    let tmp = path.with_extension("json.tmp");
    std::fs::write(&tmp, json)?;
    std::fs::rename(&tmp, path)
}

/// Set up a window's builder: the shared tabbing identifier, and hidden
/// when it is being opened as a tab, until `built` joins it to its group.
pub fn prepare<'a, R: Runtime, M: Manager<R>>(
    app: &AppHandle<R>,
    label: &str,
    builder: WebviewWindowBuilder<'a, R, M>,
) -> WebviewWindowBuilder<'a, R, M> {
    #[cfg(target_os = "macos")]
    {
        let as_tab = app
            .try_state::<Tabs>()
            .is_some_and(|t| lock(&t.pending).contains_key(label));
        let builder = builder.tabbing_identifier(TABBING_ID);
        if as_tab {
            builder.visible(false)
        } else {
            builder
        }
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (app, label);
        builder
    }
}

/// After a window is built: on macOS, give its class the tab bar's "+"
/// action, and join it to the window it was opened as a tab of, then show
/// it. AppKit is only touched on the main thread.
pub fn built<R: Runtime>(window: &WebviewWindow<R>) {
    #[cfg(target_os = "macos")]
    {
        let target = window
            .try_state::<Tabs>()
            .and_then(|t| lock(&t.pending).remove(window.label()));
        let as_tab = target.is_some();
        let fallback = window.clone();
        let window = window.clone();
        let app = window.app_handle().clone();
        let result = app.run_on_main_thread(move || {
            macos::install_new_tab_action(&window);
            if let Some(target) = target {
                macos::join(&window, &target);
                let _ = window.show();
                let _ = window.set_focus();
            }
        });
        if let Err(e) = result {
            dlog!("could not set up the window's tab: {e}");
            // Built hidden to join a group it now cannot: show it on its own
            // rather than leave it invisible.
            if as_tab {
                let _ = fallback.show();
            }
        }
    }
    #[cfg(not(target_os = "macos"))]
    let _ = window;
}

/// Open `url` in a new numbered window, as a tab of window `tab_of` where
/// there are native tabs and that window is still open. Returns the new
/// window's label. Never call it from a webview or menu callback: building a
/// window there deadlocks on Windows.
pub fn open_tab<R: Runtime>(app: &AppHandle<R>, url: Url, tab_of: Option<&str>) -> Option<String> {
    let seq = app
        .state::<AppState>()
        .window_seq
        .fetch_add(1, std::sync::atomic::Ordering::SeqCst);
    let label = format!("window-{seq}");
    let tabs = app.try_state::<Tabs>();
    if cfg!(target_os = "macos") {
        if let (Some(tabs), Some(target)) = (&tabs, tab_of) {
            if app.get_webview_window(target).is_some() {
                lock(&tabs.pending).insert(label.clone(), target.to_string());
            }
        }
    }
    match crate::build_window(app, &label, WebviewUrl::External(url)) {
        Ok(_) => Some(label),
        Err(e) => {
            if let Some(tabs) = &tabs {
                lock(&tabs.pending).remove(&label);
            }
            dlog!("could not open a new tab: {e}");
            None
        }
    }
}

/// File › New Tab and the tab bar's "+": a tab of the focused window at the
/// server's root, as New Window opens. With no server chosen there is
/// nothing to open but the picker the main window already shows.
pub fn new_tab<R: Runtime>(app: &AppHandle<R>) {
    match app.state::<AppState>().frontend() {
        Some(frontend) => {
            let target = crate::focused_window(app).map(|w| w.label().to_string());
            let url = frontend.join("/").unwrap_or(frontend);
            let app = app.clone();
            // Off the menu callback, as New Window is.
            tauri::async_runtime::spawn(async move {
                open_tab(&app, url, target.as_deref());
            });
        }
        None => crate::focus_main(app),
    }
}

/// `window`'s page changed: it finished loading, or its title changed
/// (client-side routing retitles the page without a load). The first time
/// the main window shows a restorable page the saved windows come back;
/// otherwise the open windows are saved. Spawned: windows are built here,
/// and reading a window's URL inside its webview callback would wait on the
/// main thread running that callback.
pub fn page_changed<R: Runtime>(window: &WebviewWindow<R>) {
    let window = window.clone();
    tauri::async_runtime::spawn(async move {
        let main_open = window
            .app_handle()
            .get_webview_window(MAIN_WINDOW)
            .is_some();
        restore_or_save(&window, main_open);
    });
}

/// Run the pending restore from `window` if it is ready, or save the open
/// windows once nothing is pending. Off the main thread (it builds windows).
fn restore_or_save<R: Runtime>(window: &WebviewWindow<R>, main_open: bool) {
    {
        let app = window.app_handle().clone();
        let Some(tabs) = app.try_state::<Tabs>() else {
            return;
        };
        if lock(&tabs.restore).is_none() {
            schedule_save(&app);
            return;
        }
        let Some(frontend) = app.state::<AppState>().frontend() else {
            return;
        };
        if !restore_ready(
            window.label(),
            window.url().ok().as_ref(),
            &frontend,
            main_open,
        ) {
            // Still pending: the file keeps the windows to bring back.
            return;
        }
        if tabs.restoring.swap(true, Ordering::SeqCst) {
            return;
        }
        // The session stays in place while the windows are built, so no
        // save of a half-restored set overwrites the file.
        let session = lock(&tabs.restore).clone();
        if let Some(session) = session {
            restore(&app, &session, window.label());
        }
        *lock(&tabs.restore) = None;
        schedule_save(&app);
    }
}

/// Bring `session` back around `anchor`, the window whose page made the
/// restore ready (the main window, unless it was gone): it takes the first
/// saved tab, the rest open as tabs and windows.
fn restore<R: Runtime>(app: &AppHandle<R>, session: &Session, anchor: &str) {
    let Some(frontend) = app.state::<AppState>().frontend() else {
        return;
    };
    let groups = restorable(session, &frontend);
    dlog!(
        "restoring {} window(s), {} tab(s)",
        groups.len(),
        groups.iter().map(|g| g.tabs.len()).sum::<usize>()
    );
    let mut focus = Vec::new();
    for (i, group) in groups.iter().enumerate() {
        // Per saved tab, the window it opened in; `None` where it failed.
        let mut opened: Vec<Option<String>> = Vec::new();
        for (j, raw) in group.tabs.iter().enumerate() {
            let Ok(url) = Url::parse(raw) else {
                opened.push(None);
                continue;
            };
            if i == 0 && j == 0 {
                if let Some(window) = app.get_webview_window(anchor) {
                    if needs_navigation(window.url().ok().as_ref(), &url, &frontend) {
                        let _ = window.navigate(url);
                    }
                    opened.push(Some(anchor.to_string()));
                    continue;
                }
            }
            // Each tab after the one before it: `addTabbedWindow` puts a tab
            // right after the window it joins.
            let previous = opened.iter().rev().find_map(Option::as_deref);
            let label = open_tab(app, url, previous);
            opened.push(label);
        }
        if let Some(selected) = selected_label(&opened, group.selected) {
            focus.push(selected.to_string());
        }
    }
    // The main window's group last, so it ends up in front. Queued after
    // the tabs' own joins (`built`), which select the newest tab.
    if !focus.is_empty() {
        focus.rotate_left(1);
    }
    let handle = app.clone();
    let _ = app.run_on_main_thread(move || {
        for label in focus {
            if let Some(window) = handle.get_webview_window(&label) {
                let _ = window.set_focus();
            }
        }
    });
}

/// A window closed: save the windows left. Spawned, so the snapshot is not
/// taken inside the window event.
pub fn window_destroyed<R: Runtime>(app: &AppHandle<R>, label: &str) {
    let app = app.clone();
    let main_closed = label == MAIN_WINDOW;
    tauri::async_runtime::spawn(async move {
        let pending = app
            .try_state::<Tabs>()
            .is_some_and(|tabs| lock(&tabs.restore).is_some());
        if main_closed && pending {
            // A survivor may already sit on a restorable page, with no page
            // change left to hand it the restore; offer it to each now (the
            // latch lets only one run it, and /login still never qualifies).
            for window in app.webview_windows().into_values() {
                if window.label() != MAIN_WINDOW {
                    restore_or_save(&window, false);
                }
            }
            return;
        }
        schedule_save(&app);
    });
}

/// Save the open windows on the main thread, where AppKit may be asked for
/// their tab groups.
fn schedule_save<R: Runtime>(app: &AppHandle<R>) {
    let handle = app.clone();
    if let Err(e) = app.run_on_main_thread(move || save(&handle, false)) {
        dlog!("could not schedule a save of the open windows: {e}");
    }
}

/// The app is exiting: save every open window. Runs on the main thread
/// (`RunEvent::Exit`), where on Cmd+Q the windows are all still open.
pub fn app_exiting<R: Runtime>(app: &AppHandle<R>) {
    save(app, true);
}

/// Write the open windows to `session.json`. Main thread only (AppKit).
fn save<R: Runtime>(app: &AppHandle<R>, exiting: bool) {
    let Some(tabs) = app.try_state::<Tabs>() else {
        return;
    };
    let mut exited = lock(&tabs.exited);
    if *exited {
        return;
    }
    if exiting {
        *exited = true;
    }
    if lock(&tabs.restore).is_some() {
        // Not restored yet: the file still holds windows to bring back.
        return;
    }
    let (Some(file), Some(frontend)) = (&tabs.file, app.state::<AppState>().frontend()) else {
        return;
    };
    let session = session_from_windows(&frontend, &open_windows(app));
    if !should_save(&session) {
        return;
    }
    let mut last = lock(&tabs.last_saved);
    if last.as_ref() == Some(&session) {
        return;
    }
    match write_session(file, &session) {
        Ok(()) => *last = Some(session),
        Err(e) => dlog!("could not save the open windows: {e}"),
    }
}

/// The open windows with their tab groups. Main thread only.
fn open_windows<R: Runtime>(app: &AppHandle<R>) -> Vec<OpenWindow> {
    let windows = app.webview_windows();
    #[cfg(target_os = "macos")]
    let groups = macos::tab_groups(&windows);
    windows
        .iter()
        .map(|(label, window)| {
            #[cfg(target_os = "macos")]
            let (tabs, selected) = groups.get(label).cloned().unwrap_or_default();
            #[cfg(not(target_os = "macos"))]
            let (tabs, selected) = (vec![label.clone()], Some(label.clone()));
            OpenWindow {
                label: label.clone(),
                url: window.url().ok(),
                tabs,
                selected,
            }
        })
        .collect()
}

fn lock<T>(m: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

#[cfg(target_os = "macos")]
mod macos {
    use std::collections::HashMap;
    use std::sync::OnceLock;

    use objc2::rc::Retained;
    use objc2::runtime::{AnyClass, AnyObject, Imp, Sel};
    use objc2::sel;
    use objc2_app_kit::{NSWindow, NSWindowOrderingMode};
    use tauri::{Manager, Runtime, WebviewWindow};

    use crate::dlog;

    type Action = Box<dyn Fn() + Send + Sync>;

    static NEW_TAB_ACTION: OnceLock<Action> = OnceLock::new();

    pub fn set_new_tab_action(action: Action) {
        let _ = NEW_TAB_ACTION.set(action);
    }

    /// `-[NSResponder newWindowForTab:]`, which the tab bar's "+" sends up
    /// the responder chain.
    extern "C-unwind" fn new_window_for_tab(_this: &AnyObject, _cmd: Sel, _sender: *mut AnyObject) {
        if let Some(action) = NEW_TAB_ACTION.get() {
            action();
        }
    }

    /// `window`'s NSWindow. Main thread only; it lives as long as the window.
    fn ns_window<R: Runtime>(window: &WebviewWindow<R>) -> Option<&NSWindow> {
        let ptr = window.ns_window().ok()?;
        // SAFETY: Tauri hands out the window's live NSWindow, retained by the
        // window, and this runs on the main thread.
        unsafe { ptr.cast::<NSWindow>().as_ref() }
    }

    /// AppKit shows the tab bar's "+" only when something in the responder
    /// chain implements `newWindowForTab:`. tao's NSWindow subclass does
    /// not, so the method is added to it, once per class.
    pub fn install_new_tab_action<R: Runtime>(window: &WebviewWindow<R>) {
        let Some(ns) = ns_window(window) else {
            return;
        };
        let class: &AnyClass = ns.class();
        let sel = sel!(newWindowForTab:);
        if class.responds_to(sel) {
            return;
        }
        type Method = extern "C-unwind" fn(&AnyObject, Sel, *mut AnyObject);
        // SAFETY: the function's signature is the type encoding's
        // (`v@:@`: void return, self, _cmd, an object), the one
        // `newWindowForTab:` is declared with; the class is a live,
        // registered class, and this runs on the main thread.
        let added = unsafe {
            let imp = std::mem::transmute::<Method, Imp>(new_window_for_tab);
            objc2::ffi::class_addMethod(
                class as *const AnyClass as *mut AnyClass,
                sel,
                imp,
                c"v@:@".as_ptr(),
            )
        };
        if !added.as_bool() {
            dlog!("could not add the tab bar's + action");
        }
    }

    /// Join `window` to the tab group of window `target`, right after it.
    pub fn join<R: Runtime>(window: &WebviewWindow<R>, target: &str) {
        let Some(target) = window.app_handle().get_webview_window(target) else {
            dlog!("the window to open a tab of is gone; opening a window");
            return;
        };
        let (Some(group), Some(tab)) = (ns_window(&target), ns_window(window)) else {
            return;
        };
        let already = group.tabbedWindows().is_some_and(|tabs| {
            tabs.to_vec()
                .iter()
                .any(|w| std::ptr::eq(Retained::as_ptr(w), tab))
        });
        if !already {
            group.addTabbedWindow_ordered(tab, NSWindowOrderingMode::Above);
        }
    }

    /// Each window's tab group (labels in tab-bar order) and selected tab,
    /// by label. Main thread only.
    #[allow(clippy::type_complexity)]
    pub fn tab_groups<R: Runtime>(
        windows: &HashMap<String, WebviewWindow<R>>,
    ) -> HashMap<String, (Vec<String>, Option<String>)> {
        let natives: Vec<(&str, &NSWindow)> = windows
            .iter()
            .filter_map(|(label, w)| ns_window(w).map(|ns| (label.as_str(), ns)))
            .collect();
        let label_of = |ns: &NSWindow| {
            natives
                .iter()
                .find(|(_, other)| std::ptr::eq(*other, ns))
                .map(|(label, _)| label.to_string())
        };
        natives
            .iter()
            .map(|(label, ns)| {
                let (tabs, selected) = match ns.tabGroup() {
                    Some(group) => (
                        group
                            .windows()
                            .to_vec()
                            .iter()
                            .filter_map(|w| label_of(w))
                            .collect(),
                        group.selectedWindow().and_then(|w| label_of(&w)),
                    ),
                    None => (vec![label.to_string()], Some(label.to_string())),
                };
                (label.to_string(), (tabs, selected))
            })
            .collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn frontend() -> Url {
        Url::parse("https://app.example.com").unwrap()
    }

    fn window(label: &str, url: &str, tabs: &[&str], selected: Option<&str>) -> OpenWindow {
        OpenWindow {
            label: label.to_string(),
            url: Url::parse(url).ok(),
            tabs: tabs.iter().map(|t| t.to_string()).collect(),
            selected: selected.map(str::to_string),
        }
    }

    #[test]
    fn numbered_windows_keep_no_frame() {
        assert!(is_sequential_label("window-1"));
        assert!(is_sequential_label("window-42"));
        assert!(!is_sequential_label("window-"));
        assert!(!is_sequential_label("window-a"));
        assert!(!is_sequential_label("main"));
        assert!(tracks_window_state("main"));
        assert!(!tracks_window_state("window-3"));
    }

    #[test]
    fn tab_groups_are_saved_in_tab_order_with_the_main_window_first() {
        let windows = [
            window(
                "window-4",
                "https://app.example.com/d/c",
                &["window-4"],
                Some("window-4"),
            ),
            window(
                "window-2",
                "https://app.example.com/d/b",
                &["main", "window-3", "window-2"],
                Some("window-3"),
            ),
            window(
                "main",
                "https://app.example.com/d/a",
                &["main", "window-3", "window-2"],
                Some("window-3"),
            ),
            window(
                "window-3",
                "https://app.example.com/s/x?tab=2#r",
                &["main", "window-3", "window-2"],
                Some("window-3"),
            ),
        ];
        let session = session_from_windows(&frontend(), &windows);
        assert_eq!(session.version, SESSION_VERSION);
        assert_eq!(session.server, "https://app.example.com");
        assert_eq!(
            session.groups,
            vec![
                Group {
                    tabs: vec![
                        "https://app.example.com/d/a".into(),
                        "https://app.example.com/s/x".into(),
                        "https://app.example.com/d/b".into(),
                    ],
                    selected: 1,
                },
                Group {
                    tabs: vec!["https://app.example.com/d/c".into()],
                    selected: 0,
                },
            ]
        );
    }

    #[test]
    fn only_frontend_pages_are_saved() {
        let windows = [
            window("main", "tauri://localhost/offline.html", &[], None),
            window("window-1", "https://evil.example/d/a", &[], None),
            window("window-2", "https://app.example.com/d/b", &[], None),
        ];
        let session = session_from_windows(&frontend(), &windows);
        assert_eq!(
            session.groups,
            vec![Group {
                tabs: vec!["https://app.example.com/d/b".into()],
                selected: 0,
            }]
        );
        // A group whose selected tab is dropped selects its first.
        let windows = [
            window(
                "main",
                "tauri://localhost/signin.html",
                &["main", "window-1"],
                Some("main"),
            ),
            window(
                "window-1",
                "https://app.example.com/d/b",
                &["main", "window-1"],
                Some("main"),
            ),
        ];
        let session = session_from_windows(&frontend(), &windows);
        assert_eq!(session.groups[0].selected, 0);
        assert_eq!(session.groups[0].tabs.len(), 1);
    }

    #[test]
    fn no_capability_is_saved_or_restored() {
        let f = frontend();
        let kept = |s: &str| session_url(&Url::parse(s).unwrap(), &f).map(String::from);
        for ok in [
            "https://app.example.com/",
            "https://app.example.com/documents",
            "https://app.example.com/settings",
            "https://app.example.com/templates",
            "https://app.example.com/w/ws1/chat/c1",
            "https://app.example.com/d/a",
            "https://app.example.com/s/a",
            "https://app.example.com/p/a",
            "https://app.example.com/n/a",
            "https://app.example.com/b/a",
            "https://app.example.com/f/a",
            "https://app.example.com/q/a",
        ] {
            assert_eq!(kept(ok).as_deref(), Some(ok), "{ok}");
        }
        // The query string and fragment never reach the file.
        assert_eq!(
            kept("https://app.example.com/d/a?token=s3cret&code=x#frag").as_deref(),
            Some("https://app.example.com/d/a")
        );
        for capability in [
            "https://app.example.com/shared/tok",
            "https://app.example.com/invite/tok",
            "https://app.example.com/t/tpl",
            "https://app.example.com/r/pub",
            "https://app.example.com/oauth/consent?code=x",
            "https://app.example.com/login?token=x",
            "https://app.example.com/d/",
            "https://app.example.com/demo/copy",
            "https://app.example.com/harness/hunt",
        ] {
            assert_eq!(kept(capability), None, "{capability}");
        }
        // A session file edited by hand gets the same treatment on restore.
        let session = Session {
            version: SESSION_VERSION,
            server: "https://app.example.com".into(),
            groups: vec![Group {
                tabs: vec![
                    "https://app.example.com/shared/tok".into(),
                    "https://app.example.com/d/a?token=x".into(),
                ],
                selected: 1,
            }],
        };
        assert_eq!(
            restorable(&session, &f),
            vec![Group {
                tabs: vec!["https://app.example.com/d/a".into()],
                selected: 0,
            }]
        );
    }

    #[test]
    fn a_tab_group_naming_closed_windows_keeps_the_open_ones() {
        let windows = [window(
            "window-1",
            "https://app.example.com/d/a",
            &["window-9", "window-1"],
            Some("window-9"),
        )];
        let session = session_from_windows(&frontend(), &windows);
        assert_eq!(
            session.groups,
            vec![Group {
                tabs: vec!["https://app.example.com/d/a".into()],
                selected: 0,
            }]
        );
    }

    #[test]
    fn the_session_round_trips_through_json() {
        let windows = [window("main", "https://app.example.com/d/a", &[], None)];
        let session = session_from_windows(&frontend(), &windows);
        let json = serde_json::to_string(&session).unwrap();
        assert_eq!(parse_session(&json), Some(session.clone()));
        assert_eq!(restorable(&session, &frontend()), session.groups);
    }

    #[test]
    fn a_corrupt_file_is_ignored() {
        assert_eq!(parse_session(""), None);
        assert_eq!(parse_session("{"), None);
        assert_eq!(parse_session("[]"), None);
        assert_eq!(
            parse_session(r#"{"version":1,"server":3,"groups":[]}"#),
            None
        );
        assert_eq!(
            parse_session(r#"{"version":1,"server":"https://a.example","groups":[{"tabs":"x"}]}"#),
            None
        );
    }

    #[test]
    fn nothing_is_restored_for_another_server_or_version() {
        let session = Session {
            version: SESSION_VERSION,
            server: "https://other.example.com".into(),
            groups: vec![Group {
                tabs: vec!["https://other.example.com/d/a".into()],
                selected: 0,
            }],
        };
        assert!(restorable(&session, &frontend()).is_empty());
        let session = Session {
            version: SESSION_VERSION + 1,
            server: "https://app.example.com".into(),
            groups: vec![Group {
                tabs: vec!["https://app.example.com/d/a".into()],
                selected: 0,
            }],
        };
        assert!(restorable(&session, &frontend()).is_empty());
    }

    #[test]
    fn a_restore_drops_foreign_pages_and_keeps_the_selection() {
        let session = Session {
            version: SESSION_VERSION,
            server: "https://app.example.com".into(),
            groups: vec![
                Group {
                    tabs: vec![
                        "https://evil.example/x".into(),
                        "not a url".into(),
                        "https://app.example.com/d/a".into(),
                        "https://app.example.com/d/b".into(),
                    ],
                    selected: 3,
                },
                Group {
                    tabs: vec!["tauri://localhost/index.html".into()],
                    selected: 0,
                },
                Group {
                    tabs: vec!["https://app.example.com/d/c".into()],
                    selected: 7,
                },
            ],
        };
        assert_eq!(
            restorable(&session, &frontend()),
            vec![
                Group {
                    tabs: vec![
                        "https://app.example.com/d/a".into(),
                        "https://app.example.com/d/b".into(),
                    ],
                    selected: 1,
                },
                Group {
                    tabs: vec!["https://app.example.com/d/c".into()],
                    selected: 0,
                },
            ]
        );
    }

    #[test]
    fn at_most_the_cap_is_restored() {
        let tabs: Vec<String> = (0..15)
            .map(|i| format!("https://app.example.com/d/{i}"))
            .collect();
        let session = Session {
            version: SESSION_VERSION,
            server: "https://app.example.com".into(),
            groups: vec![
                Group {
                    tabs: tabs.clone(),
                    selected: 2,
                },
                Group {
                    tabs: tabs.clone(),
                    selected: 10,
                },
                Group {
                    tabs: tabs.clone(),
                    selected: 0,
                },
            ],
        };
        let groups = restorable(&session, &frontend());
        assert_eq!(groups.len(), 2);
        assert_eq!(groups[0].tabs.len(), 15);
        assert_eq!(groups[0].selected, 2);
        assert_eq!(groups[1].tabs.len(), MAX_RESTORED_TABS - 15);
        // Its selected tab was cut: the first is selected instead.
        assert_eq!(groups[1].selected, 0);
    }

    #[test]
    fn credentials_in_the_url_are_never_saved() {
        let f = frontend();
        let kept = |s: &str| session_url(&Url::parse(s).unwrap(), &f).map(String::from);
        assert_eq!(
            kept("https://user:secret@app.example.com/d/a?token=x#y").as_deref(),
            Some("https://app.example.com/d/a")
        );
        assert_eq!(
            kept("https://user@app.example.com/documents").as_deref(),
            Some("https://app.example.com/documents")
        );
        let session = session_from_windows(
            &f,
            &[window(
                "main",
                "https://user:secret@app.example.com/d/a",
                &[],
                None,
            )],
        );
        assert_eq!(session.groups[0].tabs, vec!["https://app.example.com/d/a"]);
        assert!(!serde_json::to_string(&session).unwrap().contains("secret"));
    }

    #[test]
    fn a_session_with_no_window_never_overwrites_the_file() {
        let f = frontend();
        // The last window closed, or a quit with none open.
        assert!(!should_save(&session_from_windows(&f, &[])));
        // Only pages that are never saved are open.
        assert!(!should_save(&session_from_windows(
            &f,
            &[window("main", "https://app.example.com/login", &[], None)],
        )));
        assert!(should_save(&session_from_windows(
            &f,
            &[window("main", "https://app.example.com/d/a", &[], None)],
        )));
    }

    #[test]
    fn the_restore_waits_for_a_restorable_main_window_page() {
        let f = frontend();
        let url = |s: &str| Url::parse(s).unwrap();
        // Sign-in, the picker and error pages leave the restore pending.
        for waiting in [
            "https://app.example.com/login",
            "https://app.example.com/login?token=x",
            "tauri://localhost/index.html",
            "tauri://localhost/offline.html",
            "https://evil.example/d/a",
        ] {
            assert!(
                !restore_ready(MAIN_WINDOW, Some(&url(waiting)), &f, true),
                "{waiting}"
            );
        }
        assert!(!restore_ready(MAIN_WINDOW, None, &f, true));
        // While the main window is open, only its page counts.
        assert!(!restore_ready(
            "window-1",
            Some(&url("https://app.example.com/d/a")),
            &f,
            true
        ));
        assert!(restore_ready(
            MAIN_WINDOW,
            Some(&url("https://app.example.com/")),
            &f,
            true
        ));
        assert!(restore_ready(
            MAIN_WINDOW,
            Some(&url("https://app.example.com/documents?x=1")),
            &f,
            true
        ));
        // With the main window gone, a surviving window takes over, still
        // only on a restorable page.
        assert!(restore_ready(
            "window-1",
            Some(&url("https://app.example.com/d/a")),
            &f,
            false
        ));
        assert!(!restore_ready(
            "window-1",
            Some(&url("https://app.example.com/login")),
            &f,
            false
        ));
        assert!(!restore_ready("window-1", None, &f, false));
    }

    #[test]
    fn the_main_window_is_not_renavigated_for_a_query_or_fragment() {
        let f = frontend();
        let saved = Url::parse("https://app.example.com/d/a").unwrap();
        let live = |s: &str| Url::parse(s).ok();
        assert!(!needs_navigation(
            live("https://app.example.com/d/a").as_ref(),
            &saved,
            &f
        ));
        assert!(!needs_navigation(
            live("https://app.example.com/d/a?tab=2#r").as_ref(),
            &saved,
            &f
        ));
        assert!(needs_navigation(
            live("https://app.example.com/").as_ref(),
            &saved,
            &f
        ));
        assert!(needs_navigation(None, &saved, &f));
    }

    #[test]
    fn a_failed_tab_does_not_shift_the_selection() {
        let opened = vec![
            Some("main".to_string()),
            None,
            Some("window-2".to_string()),
            Some("window-3".to_string()),
        ];
        assert_eq!(selected_label(&opened, 2), Some("window-2"));
        assert_eq!(selected_label(&opened, 3), Some("window-3"));
        // The selected tab failed to open: the first opened one instead.
        assert_eq!(selected_label(&opened, 1), Some("main"));
        assert_eq!(selected_label(&opened, 9), Some("main"));
        assert_eq!(
            selected_label(&[None, Some("window-1".into())], 0),
            Some("window-1")
        );
        assert_eq!(selected_label(&[None], 0), None);
    }

    #[test]
    fn the_session_file_is_written_whole() {
        let dir = std::env::temp_dir().join(format!("wb-tabs-test-{}", std::process::id()));
        let path = dir.join(SESSION_FILE);
        let session = Session {
            version: SESSION_VERSION,
            server: "https://app.example.com".into(),
            groups: vec![],
        };
        write_session(&path, &session).unwrap();
        assert_eq!(read_session(&path), Some(session));
        assert!(!path.with_extension("json.tmp").exists());
        std::fs::write(&path, "garbage").unwrap();
        assert_eq!(read_session(&path), None);
        let _ = std::fs::remove_dir_all(dir);
    }
}
