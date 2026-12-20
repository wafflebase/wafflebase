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

use std::collections::HashSet;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::Duration;

use tauri::{AppHandle, CloseRequestApi, Manager, Runtime, WebviewWindow, Window};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};

use crate::{bring_to_front, dlog, AppState};

/// Evaluated in the page; `true` only when the frontend says so.
pub const UNSAVED_WORK_SCRIPT: &str = "(function () { try { return typeof window.__wafflebaseHasUnsavedWork === 'function' && window.__wafflebaseHasUnsavedWork() === true; } catch (e) { return false; } })()";

/// How long a page has to answer before it is taken as clean.
pub const ANSWER_TIMEOUT: Duration = Duration::from_millis(1500);

const CLOSE_MESSAGE: &str = "You have changes that haven't synced yet. Close anyway?";
const QUIT_MESSAGE: &str = "You have changes that haven't synced yet. Quit anyway?";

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

/// Ask `window`'s page for unsaved work. `None` when the script could not
/// be sent (taken as clean).
fn ask<R: Runtime>(window: &WebviewWindow<R>) -> Option<tokio::sync::oneshot::Receiver<String>> {
    let (tx, rx) = tokio::sync::oneshot::channel();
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

/// The page's answer by `deadline`; no answer is a clean page.
async fn answer(
    rx: Option<tokio::sync::oneshot::Receiver<String>>,
    deadline: tokio::time::Instant,
) -> bool {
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
        let Some(window) = app.get_webview_window(&label) else {
            app.state::<AppState>().close_guard.window_destroyed(&label);
            return;
        };
        let dirty = if on_frontend(&app, &window) {
            let deadline = tokio::time::Instant::now() + ANSWER_TIMEOUT;
            answer(ask(&window), deadline).await
        } else {
            false
        };
        if !dirty {
            close_now(&app, &window);
            return;
        }
        dlog!("{label} has unsaved work; asking before closing");
        bring_to_front(&window);
        let handle = app.clone();
        app.dialog()
            .message(CLOSE_MESSAGE)
            .title("Close window?")
            .kind(MessageDialogKind::Warning)
            .buttons(MessageDialogButtons::OkCancelCustom(
                "Close".into(),
                "Cancel".into(),
            ))
            .parent(&window)
            .show(move |close| {
                if close {
                    close_now(&handle, &window);
                } else {
                    handle.state::<AppState>().close_guard.keep(window.label());
                }
            });
    });
}

fn close_now<R: Runtime>(app: &AppHandle<R>, window: &WebviewWindow<R>) {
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
        let deadline = tokio::time::Instant::now() + ANSWER_TIMEOUT;
        let asked: Vec<_> = app
            .webview_windows()
            .into_values()
            .filter(|window| on_frontend(&app, window))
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
            app.exit(0);
            return;
        };
        dlog!(
            "{} has unsaved work; asking before quitting",
            window.label()
        );
        bring_to_front(&window);
        let handle = app.clone();
        app.dialog()
            .message(QUIT_MESSAGE)
            .title("Quit Wafflebase?")
            .kind(MessageDialogKind::Warning)
            .buttons(MessageDialogButtons::OkCancelCustom(
                "Quit".into(),
                "Cancel".into(),
            ))
            .parent(&window)
            .show(move |quit| {
                if quit {
                    handle.exit(0);
                } else {
                    handle.state::<AppState>().close_guard.end_quit();
                }
            });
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
    fn one_quit_is_checked_at_a_time() {
        let guard = CloseGuard::default();
        assert!(guard.begin_quit());
        assert!(!guard.begin_quit());
        guard.end_quit();
        assert!(guard.begin_quit());
    }
}
