//! Desktop sign-in, from an intercepted `/auth/github` navigation to the
//! handoff page (`docs/design/desktop-app.md` §3).
//!
//! 1. `GET <backend>/auth/providers` must report `desktop.github === true`,
//!    and on Windows must not report `desktop.windowsOrigin === false`.
//! 2. A loopback listener (`login.rs`) is started with a fresh nonce and PKCE
//!    verifier, and the system browser opens its single-use launch URL.
//! 3. On a valid callback the window is focused and loads the bundled
//!    handoff page, which takes `{ backend, code, verifier }` once through
//!    `take_handoff` and POSTs it to `<backend>/auth/desktop/session`.
//!
//! The iOS app (`cfg(mobile)`, §11) runs the same three steps with the
//! listener taken out: step 1 reads `mobile.github` instead, step 2 opens
//! `<backend>/auth/github?mode=mobile&nonce&challenge` directly and waits for
//! the one `wafflebase://auth/callback` deep link whose `state` is the
//! nonce (`mobile_signin.rs`), and step 3 is unchanged, so the handoff page
//! and `POST /auth/desktop/session` are the desktop's. The branch is
//! `cfg!(mobile)`, not `#[cfg]`, so both waits are compiled, and tested, on
//! every target.
//!
//! Sign in with Apple (`/auth/apple`) runs the identical flow: the link is
//! intercepted the same way (`navigation::web_sign_in_provider`), step 1
//! reads `desktop.apple` or `mobile.apple`, and step 2 opens
//! `<backend>/auth/apple?mode=…` with the same parameters. The backend ends
//! it in the same PKCE-bound code, so step 3 does not know which it was.
//!
//! Only one sign-in runs at a time: starting another cancels the previous
//! listener (or pending deep link), and a result from a superseded attempt
//! is dropped.

use std::sync::Mutex;
use std::time::Duration;

use serde::Serialize;
use tauri::{AppHandle, Manager, Runtime};
use tauri_plugin_opener::OpenerExt;
use url::Url;

use crate::login::{self, Canceller, Event, Listener, Outcome};
use crate::mobile_signin::{self, Pending};
use crate::navigation::Provider;
use crate::{bundled_url, dlog, AppState};

/// What the bundled sign-in page shows.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(tag = "state", content = "message", rename_all = "lowercase")]
pub enum Status {
    Idle,
    Checking,
    Waiting,
    Failed(String),
    Done,
}

/// The one-time material the handoff page redeems.
#[derive(Debug, Clone, Serialize)]
pub struct Handoff {
    pub backend: String,
    pub code: String,
    pub verifier: String,
    /// The sign-in link's `returnTo`, posted along for the backend to
    /// re-validate.
    #[serde(rename = "returnTo")]
    pub return_to: Option<String>,
}

/// What a running attempt waits on for its callback.
enum Waiter {
    /// The desktop's loopback listener.
    Loopback(Canceller),
    /// The iOS app's pending `wafflebase://` callback.
    Scheme(Pending),
}

impl Waiter {
    /// Stop the wait: the waiting task sees `Outcome::Cancelled`.
    fn release(self) {
        match self {
            Self::Loopback(canceller) => canceller.cancel(),
            // Dropping the sender closes the task's channel.
            Self::Scheme(pending) => drop(pending),
        }
    }
}

#[derive(Default)]
struct Inner {
    generation: u64,
    status: Option<Status>,
    window: Option<String>,
    waiter: Option<Waiter>,
    handoff: Option<Handoff>,
    session_post: Option<Url>,
}

impl Inner {
    fn release_waiter(&mut self) {
        if let Some(waiter) = self.waiter.take() {
            waiter.release();
        }
    }
}

#[derive(Default)]
pub struct SignIn {
    inner: Mutex<Inner>,
}

/// What a finished page load in the sign-in window means.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PageCheck {
    /// Nothing to do.
    Fine,
    /// The sign-in window loaded a page that is neither the frontend nor a
    /// bundled page: the sign-in was failed, show the error page.
    Unexpected,
}

impl SignIn {
    fn lock(&self) -> std::sync::MutexGuard<'_, Inner> {
        self.inner.lock().unwrap_or_else(|e| e.into_inner())
    }

    pub fn status(&self) -> Status {
        self.lock().status.clone().unwrap_or(Status::Idle)
    }

    /// Start a new attempt in window `label`, cancelling any running one.
    /// Returns the attempt's generation; results from older ones are dropped.
    fn begin(&self, label: &str) -> u64 {
        let mut inner = self.lock();
        inner.generation += 1;
        inner.release_waiter();
        inner.status = Some(Status::Checking);
        inner.window = Some(label.to_string());
        inner.handoff = None;
        inner.session_post = None;
        inner.generation
    }

    /// Hand the attempt's waiter to the state, if this attempt is still the
    /// current one. `false` means it was superseded: drop the waiter (and,
    /// for a listener, release it).
    fn arm(&self, generation: u64, waiter: Waiter) -> bool {
        let mut inner = self.lock();
        if inner.generation != generation {
            return false;
        }
        inner.waiter = Some(waiter);
        inner.status = Some(Status::Waiting);
        true
    }

    /// A `wafflebase://` deep link reached the app (iOS). It settles the
    /// sign-in only while one is waiting for it, and only with that attempt's
    /// nonce as `state`; the first that does spends the nonce, so a second
    /// delivery finds nothing pending. `None` when nothing was waiting (a
    /// link with no sign-in running, or after iOS terminated the app and the
    /// nonce with it): the link is dropped.
    #[cfg_attr(not(mobile), allow(dead_code))]
    pub fn deliver(&self, url: &Url) -> Option<mobile_signin::Delivery> {
        let mut inner = self.lock();
        let Some(Waiter::Scheme(pending)) = inner.waiter.as_mut() else {
            return None;
        };
        match pending.check(url) {
            Ok(outcome) => {
                let Some(Waiter::Scheme(pending)) = inner.waiter.take() else {
                    unreachable!("matched above");
                };
                pending.settle(outcome);
                Some(mobile_signin::Delivery::Accepted)
            }
            Err(rejection) => Some(mobile_signin::Delivery::Rejected(rejection)),
        }
    }

    /// The last `state` refusal a pending deep link saw, for attempt
    /// `generation`'s timeout message.
    fn scheme_last_refusal(&self, generation: u64) -> Option<login::Refusal> {
        let inner = self.lock();
        match &inner.waiter {
            Some(Waiter::Scheme(pending)) if inner.generation == generation => {
                pending.last_refusal()
            }
            _ => None,
        }
    }

    /// Fail the current attempt: release its listener and forget its
    /// handoff. A superseded attempt changes nothing.
    fn fail(&self, generation: u64, message: String) -> bool {
        let mut inner = self.lock();
        if inner.generation != generation {
            return false;
        }
        inner.release_waiter();
        inner.status = Some(Status::Failed(message));
        inner.handoff = None;
        inner.session_post = None;
        true
    }

    /// The callback was accepted: keep the handoff for one page load, and
    /// allow window `label` one POST to `session_post`. `label` is the window
    /// the handoff will load in, which is not the one sign-in started in when
    /// that one was closed meanwhile.
    fn complete(&self, generation: u64, label: &str, handoff: Handoff, session_post: Url) -> bool {
        let mut inner = self.lock();
        if inner.generation != generation {
            return false;
        }
        inner.window = Some(label.to_string());
        inner.waiter = None;
        inner.status = Some(Status::Done);
        inner.handoff = Some(handoff);
        inner.session_post = Some(session_post);
        true
    }

    /// The URL the handoff page in `label` may POST to, while a code is
    /// waiting. Other windows get nothing.
    pub fn session_post_for(&self, label: &str) -> Option<Url> {
        let inner = self.lock();
        if inner.window.as_deref() == Some(label) {
            inner.session_post.clone()
        } else {
            None
        }
    }

    /// Consume the session-POST allowance for a navigation to `url` in
    /// `label`. One navigation gets it; any later one is refused.
    pub fn take_session_post(&self, label: &str, url: &Url) -> bool {
        let mut inner = self.lock();
        let matches = inner.window.as_deref() == Some(label)
            && inner
                .session_post
                .as_ref()
                .is_some_and(|t| t.origin() == url.origin() && t.path() == url.path());
        if matches {
            inner.session_post = None;
        }
        matches
    }

    /// Window `label` was sent away from the frontend's origin after its
    /// session POST: the backend's `FRONTEND_URL` is not the server chosen in
    /// the app (an alias, a `www.` variant). Fail the sign-in so the window
    /// says so instead of waiting on the handoff page. `false` when `label`
    /// has no spent session POST, so the redirect is any other link.
    pub fn redirected_away_after_post(&self, label: &str) -> bool {
        let mut inner = self.lock();
        let spent = inner.window.as_deref() == Some(label)
            && inner.status == Some(Status::Done)
            && inner.session_post.is_none();
        if spent {
            inner.handoff = None;
            inner.status = Some(Status::Failed(
                "The server did not send you back to Wafflebase. Check that the address \
                 you chose is the server's own address (its FRONTEND_URL)."
                    .to_string(),
            ));
        }
        spent
    }

    /// The handoff material, once, to the handoff page in the window the
    /// sign-in finishes in. A second call, or a call from any other window (a
    /// stale handoff page left in one an earlier attempt ran in), gets
    /// nothing, so the verifier is handed to exactly one page load.
    pub fn take_handoff(&self, label: &str) -> Option<Handoff> {
        let mut inner = self.lock();
        if inner.window.as_deref() != Some(label) {
            return None;
        }
        inner.handoff.take()
    }

    /// A page finished loading in `label`. Back on the frontend after a
    /// handoff, the sign-in is over. Anything that is neither the frontend nor
    /// a bundled page, while a sign-in is running in that window, is wrong:
    /// the backend answers the session POST with a redirect to the frontend,
    /// so a page rendered from anywhere else (an error, or a server that is
    /// not the one the frontend sent us to) must not stay on screen in a
    /// window with no address bar.
    pub fn page_loaded(&self, label: &str, on_frontend: bool, bundled: bool) -> PageCheck {
        let mut inner = self.lock();
        let running = matches!(
            inner.status,
            Some(Status::Checking | Status::Waiting | Status::Done)
        );
        if !running || inner.window.as_deref() != Some(label) || bundled {
            return PageCheck::Fine;
        }
        if on_frontend {
            if inner.status == Some(Status::Done) {
                inner.session_post = None;
                inner.handoff = None;
                inner.window = None;
                inner.status = None;
            }
            return PageCheck::Fine;
        }
        // A new generation, as `cancel` does: a worker still checking the
        // server must not arm a listener or complete over this failure.
        inner.generation += 1;
        inner.release_waiter();
        inner.handoff = None;
        inner.session_post = None;
        inner.status = Some(Status::Failed(
            "Sign-in did not finish: the server answered with a page this app does not \
             expect. Try again, or ask the server's administrator."
                .to_string(),
        ));
        PageCheck::Unexpected
    }

    /// Cancel the running sign-in if it runs in window `label`. A page left
    /// in a window an earlier, superseded attempt ran in must not cancel the
    /// attempt running in another one.
    pub fn cancel_in(&self, label: &str) -> bool {
        // One guard for the check and the cancel: released in between, a
        // `begin` in another window could slip in and be the one cancelled.
        let mut inner = self.lock();
        if inner.window.as_deref() != Some(label) {
            return false;
        }
        Self::cancel_locked(&mut inner);
        true
    }

    /// Cancel the running sign-in, if any. Returns the window it ran in.
    pub fn cancel(&self) -> Option<String> {
        Self::cancel_locked(&mut self.lock())
    }

    fn cancel_locked(inner: &mut Inner) -> Option<String> {
        inner.generation += 1;
        inner.release_waiter();
        inner.status = None;
        inner.handoff = None;
        inner.session_post = None;
        inner.window.take()
    }
}

/// What the user-facing messages below call this flow. iOS runs the same
/// code with the scheme callback in place of the listener, and its users
/// have no desktop app to read about.
const SIGN_IN_NAME: &str = if cfg!(mobile) {
    "mobile sign-in"
} else {
    "desktop sign-in"
};

fn status_message_for_timeout(last: Option<login::Refusal>) -> String {
    let base = "Sign-in timed out. Try again.".to_string();
    match last {
        Some(r) => format!("{base} The last callback was refused: {}", r.message()),
        None => base,
    }
}

/// The browser opener for the launch URL (on iOS, the authorization URL
/// itself). Debug builds can swap in an executable for unattended smoke tests
/// (`WAFFLEBASE_DESKTOP_BROWSER`).
fn open_launch_url<R: Runtime>(app: &AppHandle<R>, launch_url: &str) -> Result<(), String> {
    #[cfg(debug_assertions)]
    if let Some(exe) = std::env::var_os("WAFFLEBASE_DESKTOP_BROWSER") {
        dlog!("opening the launch URL with WAFFLEBASE_DESKTOP_BROWSER");
        return std::process::Command::new(exe)
            .arg(launch_url)
            .spawn()
            .map(|_| ())
            .map_err(|e| format!("Could not start WAFFLEBASE_DESKTOP_BROWSER: {e}"));
    }
    app.opener()
        .open_url(launch_url, None::<&str>)
        .map_err(|e| format!("Could not open the system browser: {e}"))
}

#[derive(serde::Deserialize)]
struct Providers {
    desktop: Option<DesktopProviders>,
    mobile: Option<MobileProviders>,
}

/// `mobile` in `/auth/providers`: whether the iOS app's `mode=mobile` flow
/// is available. Absent on a server older than the iOS app.
#[derive(serde::Deserialize)]
struct MobileProviders {
    github: Option<bool>,
    /// Absent on a server older than Sign in with Apple.
    apple: Option<bool>,
}

#[derive(serde::Deserialize)]
struct DesktopProviders {
    github: Option<bool>,
    /// Absent on a server older than Sign in with Apple.
    apple: Option<bool>,
    /// Whether the server accepts `http://tauri.localhost` as a handoff
    /// origin. Only Windows hands off from it — macOS and Linux use
    /// `tauri://localhost`, which the server always accepts. Absent on a
    /// server that predates the field, which accepted it unconditionally.
    #[serde(rename = "windowsOrigin")]
    windows_origin: Option<bool>,
}

/// This platform's verdict on a server's `desktop` sign-in answer.
///
/// `windows` is whether this build's webview hands off from
/// `http://tauri.localhost`. A server that refuses that origin
/// (`WAFFLEBASE_DESKTOP_WINDOWS_ORIGIN=false`) would 403 the handoff POST at
/// the very end, after the user signed in — so Windows refuses here instead,
/// while macOS and Linux are unaffected by the setting.
///
/// `provider` picks the field: `desktop.github` or `desktop.apple`. Apple's
/// is GitHub's gate with Apple's configuration on top, so its `false` is
/// worded for either cause.
fn desktop_signin_verdict(
    desktop: Option<&DesktopProviders>,
    windows: bool,
    provider: Provider,
) -> Result<(), String> {
    let offered = desktop.and_then(|d| match provider {
        Provider::GitHub => d.github,
        Provider::Apple => d.apple,
    });
    match offered {
        Some(true) => {}
        Some(false) if provider == Provider::Apple => {
            return Err(
                "This server does not offer Sign in with Apple to the desktop app: it \
                 needs the APPLE_SIGNIN_* settings and an https sign-in address. Ask \
                 its administrator, or sign in another way."
                    .to_string(),
            )
        }
        // A current server that cannot run the loopback login: it reports
        // the same for the CLI. See `cliLoginAvailable` in the backend.
        Some(false) => {
            return Err(
                "This server has desktop sign-in turned off: it needs an https sign-in \
                 address, or COOKIE_SECURE=true behind a TLS proxy. Ask its \
                 administrator, or sign in from a web browser."
                    .to_string(),
            )
        }
        None => {
            return Err(
                "This server is too old for desktop sign-in. Ask its administrator to \
                 upgrade Wafflebase, or sign in from a web browser."
                    .to_string(),
            )
        }
    }
    if windows && desktop.and_then(|d| d.windows_origin) == Some(false) {
        return Err(
            "This server does not accept sign-in from the Windows app's window \
             (WAFFLEBASE_DESKTOP_WINDOWS_ORIGIN=false). Ask its administrator, or \
             sign in from a web browser."
                .to_string(),
        );
    }
    Ok(())
}

async fn check_providers(backend: &Url, provider: Provider) -> Result<(), String> {
    let url = backend.join("/auth/providers").map_err(|e| e.to_string())?;
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(15))
        .build()
        .map_err(|e| e.to_string())?;
    let response = client.get(url).send().await.map_err(|_| {
        format!(
            "Could not reach {} to start sign-in.",
            crate::server::origin_string(backend)
        )
    })?;
    if !response.status().is_success() {
        return Err(format!(
            "{} answered {} when asked how to sign in.",
            crate::server::origin_string(backend),
            response.status().as_u16()
        ));
    }
    let providers: Providers = response
        .json()
        .await
        .map_err(|_| "The server's sign-in options could not be read.".to_string())?;
    if cfg!(mobile) {
        let offered = providers.mobile.and_then(|m| match provider {
            Provider::GitHub => m.github,
            Provider::Apple => m.apple,
        });
        mobile_signin::verdict(provider, offered)
    } else {
        desktop_signin_verdict(providers.desktop.as_ref(), cfg!(windows), provider)
    }
}

/// Start desktop sign-in with `provider` against `backend` in window
/// `label`. Cancels any sign-in already running. Called from the navigation
/// hook (and, in debug builds, from the smoke hook), so it never blocks.
pub fn start<R: Runtime>(
    app: &AppHandle<R>,
    label: &str,
    provider: Provider,
    backend: Url,
    return_to: Option<String>,
) {
    let state = app.state::<AppState>();
    let generation = state.signin.begin(label);
    dlog!(
        "{} sign-in started against {}",
        provider.display_name(),
        crate::server::origin_string(&backend)
    );

    let app = app.clone();
    let label = label.to_string();
    tauri::async_runtime::spawn(async move {
        if let Some(window) = app.get_webview_window(&label) {
            let _ = window.navigate(bundled_url("signin.html"));
        }
        let state = app.state::<AppState>();

        // The navigation hook already sends a plaintext remote backend to
        // the system browser instead of here (`navigation::is_secure_origin`).
        // Checked again at the one place that puts the verifier and the code
        // on the wire, so no other caller — the debug smoke hook, a later
        // entry point — can start a cleartext exchange.
        if !crate::navigation::is_secure_origin(&backend) {
            state.signin.fail(
                generation,
                format!(
                    "{} is not a secure address: {SIGN_IN_NAME} needs https:// \
                     (plain http:// works only for localhost). Ask its \
                     administrator, or sign in from a web browser.",
                    crate::server::origin_string(&backend)
                ),
            );
            return;
        }

        let checked = check_providers(&backend, provider).await;
        dlog!(
            "providers checked: {}",
            match &checked {
                Ok(()) if cfg!(mobile) => format!("mobile.{} is true", provider.id()),
                Ok(()) => format!("desktop.{} is true", provider.id()),
                Err(e) => e.clone(),
            }
        );
        if let Err(message) = checked {
            state.signin.fail(generation, message);
            return;
        }

        let nonce = login::create_nonce();
        let verifier = login::create_verifier();
        let challenge = login::pkce_challenge(&verifier);
        let waited = if cfg!(mobile) {
            wait_for_scheme(&app, generation, provider, &backend, &nonce, &challenge).await
        } else {
            wait_for_loopback(&app, generation, provider, &backend, &nonce, &challenge).await
        };
        // Already failed, or superseded.
        let Some(outcome) = waited else { return };

        match outcome {
            Outcome::Code(code) => {
                dlog!("callback accepted");
                let session_post = backend
                    .join("/auth/desktop/session")
                    .expect("a backend origin joins a path");
                let handoff = Handoff {
                    backend: crate::server::origin_string(&backend),
                    code,
                    verifier,
                    return_to,
                };
                // The window sign-in started in may have been closed while
                // the browser was open; finish in another one.
                let Some(window) = crate::window_or_any(&app, &label) else {
                    state.signin.fail(
                        generation,
                        "Sign-in finished after every window was closed.".to_string(),
                    );
                    return;
                };
                if !state
                    .signin
                    .complete(generation, window.label(), handoff, session_post)
                {
                    return;
                }
                crate::bring_to_front(&window);
                let _ = window.navigate(bundled_url("handoff.html"));
            }
            Outcome::ServerRefused(code) => {
                dlog!("callback carried a server refusal");
                state
                    .signin
                    .fail(generation, login::server_refusal_message(&code));
                if let Some(window) = app.get_webview_window(&label) {
                    let _ = window.set_focus();
                }
            }
            Outcome::TimedOut(last) => {
                dlog!("sign-in timed out");
                state
                    .signin
                    .fail(generation, status_message_for_timeout(last));
            }
            Outcome::Cancelled => dlog!("sign-in cancelled"),
        }
    });
}

/// The desktop's wait: a loopback listener for the nonce, and the system
/// browser on its launch URL. `None` once the attempt failed here or was
/// superseded.
async fn wait_for_loopback<R: Runtime>(
    app: &AppHandle<R>,
    generation: u64,
    provider: Provider,
    backend: &Url,
    nonce: &str,
    challenge: &str,
) -> Option<Outcome> {
    let state = app.state::<AppState>();
    let listener = match Listener::start(nonce, |port| {
        login::authorization_url(backend, provider, port, nonce, challenge)
    }) {
        Ok(l) => l,
        Err(e) => {
            state
                .signin
                .fail(generation, format!("Could not start sign-in: {e}"));
            return None;
        }
    };
    dlog!("listener port {}", listener.port());
    if !state
        .signin
        .arm(generation, Waiter::Loopback(listener.canceller()))
    {
        return None;
    }
    if let Err(message) = open_launch_url(app, listener.launch_url()) {
        state.signin.fail(generation, message);
        return None;
    }

    let outcome = tauri::async_runtime::spawn_blocking(move || {
        listener.wait(login::CALLBACK_TIMEOUT, |event| match event {
            Event::LaunchRedirected => dlog!("launch link redirected to the server"),
            Event::LaunchSpent => dlog!("launch link visited again (410)"),
            Event::Refused(r) => dlog!("callback refused: {}", r.message()),
        })
    })
    .await
    .unwrap_or(Outcome::Cancelled);
    Some(outcome)
}

/// The iOS app's wait: no listener (iOS suspends the app while Safari is in
/// front), so the system browser opens the authorization URL itself and the
/// backend's redirect comes back as a `wafflebase://auth/callback` deep link,
/// which `SignIn::deliver` checks against the nonce. `None` once the attempt
/// failed here or was superseded.
async fn wait_for_scheme<R: Runtime>(
    app: &AppHandle<R>,
    generation: u64,
    provider: Provider,
    backend: &Url,
    nonce: &str,
    challenge: &str,
) -> Option<Outcome> {
    let state = app.state::<AppState>();
    let (pending, callback) = Pending::new(nonce);
    // Armed before the browser opens, so a redirect faster than this task
    // still finds the nonce pending.
    if !state.signin.arm(generation, Waiter::Scheme(pending)) {
        return None;
    }
    let authorization = mobile_signin::authorization_url(backend, provider, nonce, challenge);
    if let Err(message) = open_launch_url(app, authorization.as_str()) {
        state.signin.fail(generation, message);
        return None;
    }
    dlog!("waiting for the wafflebase:// callback");
    Some(
        match tokio::time::timeout(login::CALLBACK_TIMEOUT, callback).await {
            Ok(Ok(outcome)) => outcome,
            // The pending callback was dropped: superseded or cancelled.
            Ok(Err(_)) => Outcome::Cancelled,
            Err(_) => Outcome::TimedOut(state.signin.scheme_last_refusal(generation)),
        },
    )
}

/// A `wafflebase://` deep link reached the app: offer it to the running
/// sign-in. Never logs the URL, which carries the code and the nonce.
#[cfg(mobile)]
pub fn deliver_link<R: Runtime>(app: &AppHandle<R>, url: &Url) {
    let state = app.state::<AppState>();
    match state.signin.deliver(url) {
        None => dlog!("deep link dropped: no sign-in is waiting for one"),
        Some(mobile_signin::Delivery::Accepted) => dlog!("deep link accepted as the callback"),
        Some(mobile_signin::Delivery::Rejected(rejection)) => {
            dlog!("deep link refused: {rejection:?}")
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::mpsc;
    use std::thread;

    fn u(s: &str) -> Url {
        Url::parse(s).unwrap()
    }

    fn desktop(github: Option<bool>, windows_origin: Option<bool>) -> DesktopProviders {
        DesktopProviders {
            github,
            apple: None,
            windows_origin,
        }
    }

    /// Apple is read off `desktop.apple`, never `desktop.github`: a server
    /// with GitHub on and Apple off (or too old to say) refuses an Apple
    /// sign-in before the browser opens, and the Windows origin rule applies
    /// to Apple too.
    #[test]
    fn apple_reads_its_own_field() {
        let github_only = desktop(Some(true), Some(true));
        assert!(
            desktop_signin_verdict(Some(&github_only), false, Provider::Apple)
                .unwrap_err()
                .contains("too old")
        );

        let apple_off = DesktopProviders {
            apple: Some(false),
            ..desktop(Some(true), Some(true))
        };
        assert!(
            desktop_signin_verdict(Some(&apple_off), false, Provider::Apple)
                .unwrap_err()
                .contains("Sign in with Apple")
        );
        assert!(desktop_signin_verdict(Some(&apple_off), false, Provider::GitHub).is_ok());

        let apple_on = DesktopProviders {
            apple: Some(true),
            ..desktop(Some(false), Some(false))
        };
        assert!(desktop_signin_verdict(Some(&apple_on), false, Provider::Apple).is_ok());
        assert!(desktop_signin_verdict(Some(&apple_on), true, Provider::Apple).is_err());
        assert!(desktop_signin_verdict(Some(&apple_on), false, Provider::GitHub).is_err());
    }

    /// The preflight's whole reading of `/auth/providers`, platform by
    /// platform. A server whose Windows handoff origin is off must stop a
    /// Windows sign-in before the browser opens, and must not touch the
    /// other two platforms, which hand off from `tauri://localhost`.
    #[test]
    fn a_refused_windows_origin_stops_only_windows() {
        let off = desktop(Some(true), Some(false));
        assert!(desktop_signin_verdict(Some(&off), true, Provider::GitHub).is_err());
        assert!(desktop_signin_verdict(Some(&off), false, Provider::GitHub).is_ok());

        let on = desktop(Some(true), Some(true));
        assert!(desktop_signin_verdict(Some(&on), true, Provider::GitHub).is_ok());
        assert!(desktop_signin_verdict(Some(&on), false, Provider::GitHub).is_ok());

        // A server that predates the field accepted the origin
        // unconditionally, so its silence is not a refusal.
        let old = desktop(Some(true), None);
        assert!(desktop_signin_verdict(Some(&old), true, Provider::GitHub).is_ok());
    }

    #[test]
    fn a_server_without_desktop_sign_in_is_refused_everywhere() {
        for windows in [true, false] {
            // Too old for desktop sign-in at all.
            assert!(desktop_signin_verdict(None, windows, Provider::GitHub).is_err());
            assert!(desktop_signin_verdict(
                Some(&desktop(None, Some(true))),
                windows,
                Provider::GitHub
            )
            .is_err());
            // Current, but the loopback login is gated off.
            assert!(desktop_signin_verdict(
                Some(&desktop(Some(false), Some(true))),
                windows,
                Provider::GitHub
            )
            .is_err());
        }
    }

    fn handoff() -> Handoff {
        Handoff {
            backend: "https://api.example.com".into(),
            code: "c".into(),
            verifier: "v".into(),
            return_to: None,
        }
    }

    /// A real listener whose wait runs on a thread; the receiver reports how
    /// the wait ended.
    fn listener() -> (Canceller, mpsc::Receiver<Outcome>) {
        let listener = Listener::start("n", |port| {
            login::authorization_url(
                &u("https://api.example.com"),
                Provider::GitHub,
                port,
                "n",
                "c",
            )
        })
        .unwrap();
        let canceller = listener.canceller();
        let (tx, rx) = mpsc::channel();
        thread::spawn(move || {
            let _ = tx.send(listener.wait(Duration::from_secs(30), |_| {}));
        });
        (canceller, rx)
    }

    #[test]
    fn failing_releases_the_listener() {
        let signin = SignIn::default();
        let generation = signin.begin("main");
        let (canceller, outcome) = listener();
        assert!(signin.arm(generation, Waiter::Loopback(canceller)));
        assert_eq!(signin.status(), Status::Waiting);
        assert!(signin.fail(generation, "timed out".into()));
        assert_eq!(signin.status(), Status::Failed("timed out".into()));
        assert_eq!(
            outcome.recv_timeout(Duration::from_secs(5)).unwrap(),
            Outcome::Cancelled
        );
    }

    #[test]
    fn a_superseded_attempt_changes_nothing() {
        let signin = SignIn::default();
        let old = signin.begin("main");
        let new = signin.begin("main");
        assert!(!signin.fail(old, "could not open the browser".into()));
        assert_eq!(signin.status(), Status::Checking);
        let (canceller, outcome) = listener();
        assert!(!signin.arm(old, Waiter::Loopback(canceller.clone())));
        canceller.cancel();
        assert_eq!(
            outcome.recv_timeout(Duration::from_secs(5)).unwrap(),
            Outcome::Cancelled
        );
        assert!(!signin.complete(
            old,
            "main",
            handoff(),
            u("https://api.example.com/auth/desktop/session")
        ));
        assert!(signin.session_post_for("main").is_none());
        assert!(signin.complete(
            new,
            "main",
            handoff(),
            u("https://api.example.com/auth/desktop/session")
        ));
    }

    #[test]
    fn a_new_attempt_cancels_the_running_listener() {
        let signin = SignIn::default();
        let generation = signin.begin("main");
        let (canceller, outcome) = listener();
        assert!(signin.arm(generation, Waiter::Loopback(canceller)));
        signin.begin("main");
        assert_eq!(
            outcome.recv_timeout(Duration::from_secs(5)).unwrap(),
            Outcome::Cancelled
        );
    }

    #[test]
    fn session_post_is_one_shot_and_scoped_to_the_sign_in_window() {
        let signin = SignIn::default();
        let generation = signin.begin("main");
        let post = u("https://api.example.com/auth/desktop/session");
        assert!(signin.complete(generation, "main", handoff(), post.clone()));
        assert!(signin.session_post_for("window-2").is_none());
        assert_eq!(signin.session_post_for("main"), Some(post.clone()));
        assert!(!signin.take_session_post("window-2", &post));
        assert!(!signin.take_session_post("main", &u("https://evil.example/auth/desktop/session")));
        assert!(signin.take_session_post("main", &post));
        assert!(
            !signin.take_session_post("main", &post),
            "a second POST is refused"
        );
        assert!(signin.session_post_for("main").is_none());
    }

    #[test]
    fn completing_in_another_window_moves_the_session_post_there() {
        let signin = SignIn::default();
        let generation = signin.begin("window-1");
        let post = u("https://api.example.com/auth/desktop/session");
        assert!(signin.complete(generation, "main", handoff(), post.clone()));
        assert!(signin.session_post_for("window-1").is_none());
        assert_eq!(signin.session_post_for("main"), Some(post));
    }

    #[test]
    fn a_redirect_away_after_the_session_post_fails_the_sign_in() {
        let signin = SignIn::default();
        let generation = signin.begin("main");
        let post = u("https://api.example.com/auth/desktop/session");
        signin.complete(generation, "main", handoff(), post.clone());
        assert!(
            !signin.redirected_away_after_post("main"),
            "the POST is not spent yet"
        );
        assert!(signin.take_session_post("main", &post));
        assert!(!signin.redirected_away_after_post("window-2"));
        assert!(signin.redirected_away_after_post("main"));
        assert!(matches!(signin.status(), Status::Failed(_)));
        assert!(
            !signin.redirected_away_after_post("main"),
            "once failed, other links are links"
        );
    }

    #[test]
    fn handoff_is_handed_out_once() {
        let signin = SignIn::default();
        let generation = signin.begin("main");
        signin.complete(
            generation,
            "main",
            handoff(),
            u("https://api.example.com/auth/desktop/session"),
        );
        assert!(signin.take_handoff("main").is_some());
        assert!(signin.take_handoff("main").is_none());
    }

    #[test]
    fn landing_on_the_frontend_after_handoff_ends_the_sign_in() {
        let signin = SignIn::default();
        let generation = signin.begin("main");
        signin.complete(
            generation,
            "main",
            handoff(),
            u("https://api.example.com/auth/desktop/session"),
        );
        assert_eq!(
            signin.page_loaded("main", false, true),
            PageCheck::Fine,
            "handoff page"
        );
        assert_eq!(signin.page_loaded("main", true, false), PageCheck::Fine);
        assert_eq!(signin.status(), Status::Idle);
        assert!(signin.session_post_for("main").is_none());
    }

    #[test]
    fn an_unexpected_page_in_the_sign_in_window_fails_it() {
        let signin = SignIn::default();
        let generation = signin.begin("main");
        signin.complete(
            generation,
            "main",
            handoff(),
            u("https://evil.example/auth/desktop/session"),
        );
        // The session response rendered instead of redirecting.
        assert_eq!(
            signin.page_loaded("main", false, false),
            PageCheck::Unexpected
        );
        assert!(matches!(signin.status(), Status::Failed(_)));
        assert!(signin.session_post_for("main").is_none());
        assert!(signin.take_handoff("main").is_none());
    }

    #[test]
    fn unexpected_page_check_ignores_other_windows_and_idle_state() {
        let signin = SignIn::default();
        assert_eq!(
            signin.page_loaded("main", false, false),
            PageCheck::Fine,
            "no sign-in"
        );
        let generation = signin.begin("main");
        let (canceller, outcome) = listener();
        signin.arm(generation, Waiter::Loopback(canceller));
        assert_eq!(
            signin.page_loaded("window-2", false, false),
            PageCheck::Fine
        );
        assert_eq!(signin.status(), Status::Waiting);
        // While waiting, the sign-in window showing a foreign page fails it
        // and releases the listener.
        assert_eq!(
            signin.page_loaded("main", false, false),
            PageCheck::Unexpected
        );
        assert_eq!(
            outcome.recv_timeout(Duration::from_secs(5)).unwrap(),
            Outcome::Cancelled
        );
        // Once failed, nothing more happens.
        assert_eq!(signin.page_loaded("main", false, false), PageCheck::Fine);
    }

    #[test]
    fn a_page_load_failure_drops_the_workers_later_results() {
        let signin = SignIn::default();
        let generation = signin.begin("main");
        // Still checking the server when the window shows a foreign page.
        assert_eq!(
            signin.page_loaded("main", false, false),
            PageCheck::Unexpected
        );
        let (canceller, _outcome) = listener();
        assert!(
            !signin.arm(generation, Waiter::Loopback(canceller)),
            "armed after failing"
        );
        assert!(!signin.complete(
            generation,
            "main",
            handoff(),
            u("https://api.example.com/auth/desktop/session"),
        ));
        assert!(matches!(signin.status(), Status::Failed(_)));
        assert!(signin.take_handoff("main").is_none());
    }

    #[test]
    fn handoff_goes_only_to_the_window_the_sign_in_finishes_in() {
        let signin = SignIn::default();
        let generation = signin.begin("main");
        signin.complete(
            generation,
            "main",
            handoff(),
            u("https://api.example.com/auth/desktop/session"),
        );
        assert!(signin.take_handoff("window-2").is_none());
        assert!(signin.take_handoff("main").is_some());
    }

    // The iOS app's wait: a pending `wafflebase://` callback in place of
    // the listener, under the same generation rules.

    const NONCE: &str = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

    fn scheme(signin: &SignIn, generation: u64) -> tokio::sync::oneshot::Receiver<Outcome> {
        let (pending, rx) = Pending::new(NONCE);
        assert!(signin.arm(generation, Waiter::Scheme(pending)));
        rx
    }

    fn link(query: &str) -> Url {
        u(&format!("wafflebase://auth/callback?{query}"))
    }

    #[test]
    fn a_deep_link_settles_the_pending_sign_in_once() {
        let signin = SignIn::default();
        let generation = signin.begin("main");
        let mut rx = scheme(&signin, generation);
        assert_eq!(signin.status(), Status::Waiting);
        assert_eq!(
            signin.deliver(&link(&format!("code=real&state={NONCE}"))),
            Some(mobile_signin::Delivery::Accepted)
        );
        assert_eq!(rx.try_recv().unwrap(), Outcome::Code("real".into()));
        // The nonce is spent: a replay, or a second app's copy, finds
        // nothing waiting.
        assert_eq!(
            signin.deliver(&link(&format!("code=again&state={NONCE}"))),
            None
        );
    }

    #[test]
    fn a_forged_deep_link_is_refused_and_the_wait_goes_on() {
        let signin = SignIn::default();
        let generation = signin.begin("main");
        let mut rx = scheme(&signin, generation);
        for (query, rejection) in [
            (
                "code=attacker&state=nope".to_string(),
                mobile_signin::Rejection::Refused(login::Refusal::BadState),
            ),
            (
                format!("code=a&code=b&state={NONCE}"),
                mobile_signin::Rejection::Malformed,
            ),
        ] {
            assert_eq!(
                signin.deliver(&link(&query)),
                Some(mobile_signin::Delivery::Rejected(rejection))
            );
        }
        assert_eq!(
            signin.deliver(&u(&format!("wafflebase://auth/other?code=x&state={NONCE}"))),
            Some(mobile_signin::Delivery::Rejected(
                mobile_signin::Rejection::NotCallback
            ))
        );
        assert!(rx.try_recv().is_err(), "no refusal settles the wait");
        assert_eq!(
            signin.scheme_last_refusal(generation),
            Some(login::Refusal::BadState)
        );
        assert_eq!(signin.scheme_last_refusal(generation + 1), None);
        assert_eq!(
            signin.deliver(&link(&format!("error=no_email&state={NONCE}"))),
            Some(mobile_signin::Delivery::Accepted)
        );
        assert_eq!(
            rx.try_recv().unwrap(),
            Outcome::ServerRefused("no_email".into())
        );
    }

    #[test]
    fn a_deep_link_with_no_sign_in_waiting_is_dropped() {
        let signin = SignIn::default();
        let link = link(&format!("code=c&state={NONCE}"));
        assert_eq!(signin.deliver(&link), None, "idle");
        // Checking the server: nothing pending yet.
        signin.begin("main");
        assert_eq!(signin.deliver(&link), None, "checking");
        // A desktop listener is not fed deep links.
        let generation = signin.begin("main");
        let (canceller, _outcome) = listener();
        assert!(signin.arm(generation, Waiter::Loopback(canceller)));
        assert_eq!(signin.deliver(&link), None, "loopback");
        signin.cancel();
    }

    #[test]
    fn a_new_attempt_or_a_cancel_releases_the_pending_deep_link() {
        let signin = SignIn::default();
        let old = signin.begin("main");
        let mut old_rx = scheme(&signin, old);
        let new = signin.begin("main");
        assert_eq!(
            old_rx.try_recv(),
            Err(tokio::sync::oneshot::error::TryRecvError::Closed)
        );
        // The old attempt's nonce is no longer accepted.
        assert_eq!(
            signin.deliver(&link(&format!("code=c&state={NONCE}"))),
            None
        );
        let (pending, _rx) = Pending::new(NONCE);
        assert!(!signin.arm(old, Waiter::Scheme(pending)), "superseded");

        let mut rx = scheme(&signin, new);
        assert!(signin.fail(new, "could not open the browser".into()));
        assert_eq!(
            rx.try_recv(),
            Err(tokio::sync::oneshot::error::TryRecvError::Closed)
        );

        let generation = signin.begin("main");
        let mut rx = scheme(&signin, generation);
        assert_eq!(signin.cancel(), Some("main".into()));
        assert_eq!(
            rx.try_recv(),
            Err(tokio::sync::oneshot::error::TryRecvError::Closed)
        );
    }

    #[test]
    fn cancel_in_leaves_a_sign_in_in_another_window_running() {
        let signin = SignIn::default();
        signin.begin("window-1");
        let generation = signin.begin("window-2");
        let (canceller, outcome) = listener();
        assert!(signin.arm(generation, Waiter::Loopback(canceller)));
        // window-1 still shows the page of the attempt window-2 replaced.
        assert!(!signin.cancel_in("window-1"));
        assert_eq!(signin.status(), Status::Waiting);
        assert!(outcome.recv_timeout(Duration::from_millis(50)).is_err());
        assert!(signin.cancel_in("window-2"));
        assert_eq!(signin.status(), Status::Idle);
    }
}
