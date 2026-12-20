//! The unsaved-work guard on closing a window and quitting the app.
//!
//! The frontend's pages get no IPC (capabilities/local.json), so the shell
//! asks them instead: a page that may hold edits the server has not
//! acknowledged yet defines `window.__wafflebaseHasUnsavedWork`, a function
//! returning `true` while it does. Before a window on the frontend closes,
//! and before Quit, the shell evaluates it (`eval_with_callback`) and, on
//! `true`, asks the user to confirm. A page without the function, one that
//! throws, and one that does not answer within `ANSWER_TIMEOUT` (a hung or
//! mid-navigation page) is taken as clean: the guard must never keep a
//! window open that the user wants closed.
//!
//! Closing: the first `CloseRequested` is always prevented and the check
//! runs off the event callback; a window allowed to close is closed again
//! and its second `CloseRequested` passes (`CloseAction::Allow`), so the
//! window-state plugin still saves its geometry on it. A close requested
//! while a check is running is swallowed (`CloseAction::Wait`).
//!
//! Quitting: macOS's predefined Quit sends `terminate:`, which tao turns
//! straight into `RunEvent::Exit` (`applicationWillTerminate`), with no
//! `ExitRequested` or `CloseRequested` to stop it, and Windows' predefined
//! Exit posts `WM_QUIT` the same way. So the menu's Quit is the shell's own
//! item (`build_menu`), which runs `quit` here and exits with `app.exit(0)`
//! (`ExitRequested { code: Some(0) }`, then `Exit`, where a downloaded update
//! is installed). Quitting from the Dock's menu, at logout or shutdown still
//! goes through `terminate:` and is not guarded.
//!
//! Changing server: choosing another server in the picker closes every other
//! window, and Change server… replaces the main window's page with the
//! picker. Both ask the windows they would drop first (`confirm_discard`,
//! against the server still in use) and confirm once; on Cancel nothing
//! changes. Windows a switch closes after that go past the guard
//! (`close_without_asking`): asking them again, against the new server,
//! would find no frontend page and let them close unasked anyway.

use std::collections::HashSet;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::Duration;

use tauri::{AppHandle, CloseRequestApi, Manager, Runtime, WebviewWindow, Window};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};
use tokio::sync::oneshot;

use crate::{bring_to_front, dlog, AppState};

/// Evaluated in the page; `true` only when the frontend says so.
pub const UNSAVED_WORK_SCRIPT: &str = "(function () { try { return typeof window.__wafflebaseHasUnsavedWork === 'function' && window.__wafflebaseHasUnsavedWork() === true; } catch (e) { return false; } })()";

/// How long a page has to answer before it is taken as clean.
pub const ANSWER_TIMEOUT: Duration = Duration::from_millis(1500);

/// Whether an `eval_with_callback` result, the script's value as JSON, says
/// the page has unsaved work.
pub fn has_unsaved_work(result: &str) -> bool {
    result.trim() == "true"
}

#[derive(Debug, PartialEq, Eq)]
pub enum CloseAction {
    /// Let this close through: the window was checked and may close.
    Allow,
    /// Prevent it and check the page.
    Check,
    /// Prevent it: a check for this window is already running.
    Wait,
}

#[derive(Default)]
struct Labels {
    allowed: HashSet<String>,
    checking: HashSet<String>,
}

#[derive(Default)]
pub struct CloseGuard {
    labels: Mutex<Labels>,
    quitting: AtomicBool,
}

impl CloseGuard {
    fn labels(&self) -> std::sync::MutexGuard<'_, Labels> {
        self.labels.lock().unwrap_or_else(|e| e.into_inner())
    }

    pub fn close_requested(&self, label: &str) -> CloseAction {
        let mut labels = self.labels();
        if labels.allowed.contains(label) {
            CloseAction::Allow
        } else if !labels.checking.insert(label.to_string()) {
            CloseAction::Wait
        } else {
            CloseAction::Check
        }
    }

    /// The check passed (or the user confirmed): the next close goes through.
    pub fn allow(&self, label: &str) {
        let mut labels = self.labels();
        labels.checking.remove(label);
        labels.allowed.insert(label.to_string());
    }

    /// The user kept the window: a later close is checked again.
    pub fn keep(&self, label: &str) {
        self.labels().checking.remove(label);
    }

    pub fn window_destroyed(&self, label: &str) {
        let mut labels = self.labels();
        labels.checking.remove(label);
        labels.allowed.remove(label);
    }

    /// Start a quit; `false` when one is already being checked.
    pub fn begin_quit(&self) -> bool {
        !self.quitting.swap(true, Ordering::SeqCst)
    }

    pub fn end_quit(&self) {
        self.quitting.store(false, Ordering::SeqCst);
    }
}

/// Runs its closure when dropped: on every way out of the task holding it,
/// a return, a panic or the task being dropped mid-await.
///
/// The close and quit checks latch (`checking`, `quitting`) while they wait
/// on the page and then on the user's answer, and hold the latch through a
/// `Release` instead of clearing it at each return, so no path out of the
/// check leaves the window unclosable or Quit swallowed. The dialog's answer
/// gets no timeout: a dialog still on screen and one whose callback was lost
/// look the same from here, and a timeout would close a window (and drop its
/// edits) while the user is still reading the question. A callback that is
/// dropped unanswered closes the channel, which reads as Cancel.
struct Release<F: FnOnce()>(Option<F>);

impl<F: FnOnce()> Release<F> {
    fn new(release: F) -> Self {
        Self(Some(release))
    }
}

impl<F: FnOnce()> Drop for Release<F> {
    fn drop(&mut self) {
        if let Some(release) = self.0.take() {
            release();
        }
    }
}

/// The user's answer to the dialog: proceed only on an explicit yes. A
/// callback dropped without answering (the dialog went away) is Cancel.
async fn user_proceeds(rx: oneshot::Receiver<bool>) -> bool {
    rx.await.unwrap_or(false)
}

/// Ask `window`'s page for unsaved work. `None` when the script could not
/// be sent (taken as clean).
fn ask<R: Runtime>(window: &WebviewWindow<R>) -> Option<oneshot::Receiver<String>> {
    let (tx, rx) = oneshot::channel();
    // `eval_with_callback` takes an `Fn`; the answer is sent once.
    let tx = Mutex::new(Some(tx));
    let sent = window.eval_with_callback(UNSAVED_WORK_SCRIPT, move |result| {
        if let Some(tx) = tx.lock().unwrap_or_else(|e| e.into_inner()).take() {
            let _ = tx.send(result);
        }
    });
    match sent {
        Ok(()) => Some(rx),
        Err(e) => {
            dlog!("could not ask {} for unsaved work: {e}", window.label());
            None
        }
    }
}

/// The page's answer by `deadline`: unsaved work only on a literal `true`.
/// A script that could not be sent, a page that went away without answering
/// and one that did not answer in time are all clean.
async fn answer(rx: Option<oneshot::Receiver<String>>, deadline: tokio::time::Instant) -> bool {
    let Some(rx) = rx else {
        return false;
    };
    match tokio::time::timeout_at(deadline, rx).await {
        Ok(Ok(result)) => has_unsaved_work(&result),
        Ok(Err(_)) => false,
        Err(_) => {
            dlog!("the page did not answer the unsaved-work check in time");
            false
        }
    }
}

/// Whether `window` shows the frontend, the only pages that can hold work.
fn on_frontend<R: Runtime>(app: &AppHandle<R>, window: &WebviewWindow<R>) -> bool {
    let frontend = app.state::<AppState>().frontend();
    match (frontend, window.url()) {
        (Some(frontend), Ok(url)) => frontend.origin() == url.origin(),
        _ => false,
    }
}

/// What the user is asked before work that has not synced is dropped.
pub struct Prompt {
    title: &'static str,
    message: &'static str,
    /// The button that goes ahead; the other is Cancel.
    proceed: &'static str,
}

const CLOSE: Prompt = Prompt {
    title: "Close window?",
    message: "You have changes that haven't synced yet. Close anyway?",
    proceed: "Close",
};

const QUIT: Prompt = Prompt {
    title: "Quit Wafflebase?",
    message: "You have changes that haven't synced yet. Quit anyway?",
    proceed: "Quit",
};

/// Choosing another server closes every other window.
pub const SWITCH_SERVER: Prompt = Prompt {
    title: "Change server?",
    message:
        "You have changes that haven't synced yet. Changing the server closes them. Change anyway?",
    proceed: "Change Server",
};

/// Change server… replaces the page with the server picker.
pub const LEAVE_FOR_PICKER: Prompt = Prompt {
    title: "Change server?",
    message: "You have changes that haven't synced yet. Leave this page anyway?",
    proceed: "Leave",
};

/// Settings… routes the page away from the document it shows.
pub const OPEN_SETTINGS: Prompt = Prompt {
    title: "Open Settings?",
    message: "You have changes that haven't synced yet. Open Settings anyway?",
    proceed: "Open Settings",
};

/// Whether work in `windows` may be dropped: asks every one of them that
/// shows the frontend at once (the frontend as it is now, so call this
/// before switching it) and, when any has unsaved work, brings it to the
/// front and asks the user once.
pub async fn confirm_discard<R: Runtime>(
    app: &AppHandle<R>,
    windows: impl IntoIterator<Item = WebviewWindow<R>>,
    prompt: &Prompt,
) -> bool {
    let deadline = tokio::time::Instant::now() + ANSWER_TIMEOUT;
    let asked: Vec<_> = windows
        .into_iter()
        .filter(|window| on_frontend(app, window))
        .map(|window| {
            let rx = ask(&window);
            (window, rx)
        })
        .collect();
    let mut dirty = None;
    for (window, rx) in asked {
        if answer(rx, deadline).await && dirty.is_none() {
            dirty = Some(window);
        }
    }
    let Some(window) = dirty else {
        return true;
    };
    dlog!("{} has unsaved work; asking first", window.label());
    bring_to_front(&window);
    let (tx, rx) = oneshot::channel();
    app.dialog()
        .message(prompt.message)
        .title(prompt.title)
        .kind(MessageDialogKind::Warning)
        .buttons(MessageDialogButtons::OkCancelCustom(
            prompt.proceed.into(),
            "Cancel".into(),
        ))
        .parent(&window)
        .show(move |proceed| {
            let _ = tx.send(proceed);
        });
    user_proceeds(rx).await
}

/// `WindowEvent::CloseRequested` for `window`.
pub fn close_requested<R: Runtime>(window: &Window<R>, api: &CloseRequestApi) {
    let app = window.app_handle().clone();
    let label = window.label().to_string();
    let guard = &app.state::<AppState>().close_guard;
    match guard.close_requested(&label) {
        CloseAction::Allow => return,
        CloseAction::Wait => {
            api.prevent_close();
            return;
        }
        CloseAction::Check => api.prevent_close(),
    }
    // Off the window-event callback: the page's URL and the script's answer
    // both come back through the event loop this callback is running on.
    tauri::async_runtime::spawn(async move {
        // Clears `checking` however this task ends; after `allow` or
        // `window_destroyed` it is a no-op.
        let _release = Release::new({
            let app = app.clone();
            let label = label.clone();
            move || app.state::<AppState>().close_guard.keep(&label)
        });
        let Some(window) = app.get_webview_window(&label) else {
            app.state::<AppState>().close_guard.window_destroyed(&label);
            return;
        };
        if confirm_discard(&app, [window.clone()], &CLOSE).await {
            close_without_asking(&app, &window);
        }
    });
}

/// Close `window` past the guard: its work was checked already.
pub fn close_without_asking<R: Runtime>(app: &AppHandle<R>, window: &WebviewWindow<R>) {
    app.state::<AppState>().close_guard.allow(window.label());
    if let Err(e) = window.close() {
        dlog!("could not close {}: {e}", window.label());
    }
}

/// The menu's Quit: ask every window on the frontend at once, confirm once
/// if any has unsaved work, then exit.
pub fn quit<R: Runtime>(app: &AppHandle<R>) {
    if !app.state::<AppState>().close_guard.begin_quit() {
        return;
    }
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        // Clears `quitting` however this task ends, so a Quit that did not
        // exit (cancelled, or the dialog lost) can be chosen again.
        let _release = Release::new({
            let app = app.clone();
            move || app.state::<AppState>().close_guard.end_quit()
        });
        let windows = app.webview_windows().into_values();
        if confirm_discard(&app, windows, &QUIT).await {
            app.exit(0);
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_a_literal_true_is_unsaved_work() {
        assert!(has_unsaved_work("true"));
        assert!(has_unsaved_work(" true\n"));
        for clean in ["false", "", "null", "undefined", "\"true\"", "1", "{}"] {
            assert!(!has_unsaved_work(clean), "{clean:?}");
        }
    }

    #[test]
    fn the_script_asks_the_frontend_contract_and_never_throws() {
        assert!(
            UNSAVED_WORK_SCRIPT.contains("typeof window.__wafflebaseHasUnsavedWork === 'function'")
        );
        assert!(UNSAVED_WORK_SCRIPT.contains("window.__wafflebaseHasUnsavedWork() === true"));
        assert!(UNSAVED_WORK_SCRIPT.contains("catch (e) { return false; }"));
    }

    fn answer_to(sent: Option<&str>) -> bool {
        let (tx, rx) = oneshot::channel();
        if let Some(result) = sent {
            tx.send(result.to_string()).unwrap();
        } else {
            drop(tx);
        }
        let deadline = tokio::time::Instant::now() + ANSWER_TIMEOUT;
        tauri::async_runtime::block_on(answer(Some(rx), deadline))
    }

    #[test]
    fn only_an_answered_true_keeps_the_window() {
        assert!(answer_to(Some("true")));
        for clean in ["false", "null", "undefined", "{not json", ""] {
            assert!(!answer_to(Some(clean)), "{clean:?}");
        }
        // The page went away (its callback dropped) without answering.
        assert!(!answer_to(None));
        // The script could not be sent.
        let deadline = tokio::time::Instant::now() + ANSWER_TIMEOUT;
        assert!(!tauri::async_runtime::block_on(answer(None, deadline)));
    }

    #[test]
    fn a_page_that_does_not_answer_in_time_is_clean() {
        let (tx, rx) = oneshot::channel::<String>();
        let deadline = tokio::time::Instant::now() + Duration::from_millis(20);
        assert!(!tauri::async_runtime::block_on(answer(Some(rx), deadline)));
        // A late answer changes nothing: the receiver is gone.
        assert!(tx.send("true".into()).is_err());
    }

    #[test]
    fn a_window_is_checked_once_then_allowed() {
        let guard = CloseGuard::default();
        assert_eq!(guard.close_requested("main"), CloseAction::Check);
        // A second close while the page is asked is swallowed.
        assert_eq!(guard.close_requested("main"), CloseAction::Wait);
        // Other windows are checked on their own.
        assert_eq!(guard.close_requested("window-1"), CloseAction::Check);
        guard.allow("main");
        assert_eq!(guard.close_requested("main"), CloseAction::Allow);
        // A recreated window with the same label starts over.
        guard.window_destroyed("main");
        assert_eq!(guard.close_requested("main"), CloseAction::Check);
    }

    #[test]
    fn a_kept_window_is_checked_again() {
        let guard = CloseGuard::default();
        assert_eq!(guard.close_requested("main"), CloseAction::Check);
        guard.keep("main");
        assert_eq!(guard.close_requested("main"), CloseAction::Check);
    }

    #[test]
    fn a_dialog_dropped_without_an_answer_is_cancel() {
        let (tx, rx) = oneshot::channel::<bool>();
        drop(tx);
        assert!(!tauri::async_runtime::block_on(user_proceeds(rx)));
        let (tx, rx) = oneshot::channel();
        tx.send(true).unwrap();
        assert!(tauri::async_runtime::block_on(user_proceeds(rx)));
        let (tx, rx) = oneshot::channel();
        tx.send(false).unwrap();
        assert!(!tauri::async_runtime::block_on(user_proceeds(rx)));
    }

    #[test]
    fn the_latches_are_released_on_every_way_out() {
        let guard = CloseGuard::default();
        let check = |exit: fn()| {
            assert_eq!(guard.close_requested("main"), CloseAction::Check);
            assert!(guard.begin_quit());
            let _ = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
                let _close = Release::new(|| guard.keep("main"));
                let _quit = Release::new(|| guard.end_quit());
                exit();
            }));
            // Closable and quittable again, not latched.
            assert_eq!(guard.close_requested("main"), CloseAction::Check);
            guard.keep("main");
            assert!(guard.begin_quit());
            guard.end_quit();
        };
        // A return (Cancel, or the dialog's callback dropped).
        check(|| {});
        // A panic in the check.
        check(|| panic!("lost"));
    }

    #[test]
    fn a_check_dropped_mid_await_releases_its_latch() {
        let guard = CloseGuard::default();
        assert_eq!(guard.close_requested("main"), CloseAction::Check);
        let (_tx, rx) = oneshot::channel::<bool>();
        let task = async {
            let _close = Release::new(|| guard.keep("main"));
            user_proceeds(rx).await
        };
        // Started and never finished: the dialog's answer never came.
        let deadline = tokio::time::Instant::now() + Duration::from_millis(20);
        let timed_out =
            tauri::async_runtime::block_on(async { tokio::time::timeout_at(deadline, task).await });
        assert!(timed_out.is_err());
        assert_eq!(guard.close_requested("main"), CloseAction::Check);
    }

    #[test]
    fn a_confirmed_close_stays_allowed() {
        let guard = CloseGuard::default();
        assert_eq!(guard.close_requested("main"), CloseAction::Check);
        {
            let _close = Release::new(|| guard.keep("main"));
            guard.allow("main");
        }
        assert_eq!(guard.close_requested("main"), CloseAction::Allow);
    }

    #[test]
    fn one_quit_is_checked_at_a_time() {
        let guard = CloseGuard::default();
        assert!(guard.begin_quit());
        assert!(!guard.begin_quit());
        guard.end_quit();
        assert!(guard.begin_quit());
    }
}
