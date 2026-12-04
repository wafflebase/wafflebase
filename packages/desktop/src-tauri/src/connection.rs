//! Whether the chosen server answers, checked before a window is sent to it,
//! and the bundled unreachable-server page while it does not
//! (`docs/design/desktop-app.md` §2).
//!
//! A webview that cannot reach its page shows nothing: WKWebView reports a
//! failed first load to no callback wry forwards, and WebView2 reports it as
//! an ordinary `Finished`. So instead of waiting for a failure the shell
//! cannot see, it asks first. `open` probes the server's start URL from Rust
//! and loads it only once something answers. If it does not, the start page
//! is loaded once anyway, in case a Service Worker serves the cached app
//! (design §10); if none does, the window shows `offline.html`, and the
//! probe repeats on a backoff (2 s doubling to 30 s) and opens the server as
//! soon as it answers.
//!
//! Only one probe runs at a time. Opening a server again, leaving the page,
//! changing server or closing the window cancels the running one at once.
//!
//! On iOS the window does not wait for the probe: `launch` opens it at once on
//! the offline page, which there doubles as the launch page: transparent,
//! over the copy of the launch screen the shell keeps behind the webview
//! (`configure_ios_webview`), and empty until "Connecting…" is due. So the
//! launch screen hands over to a window that looks the same rather than to
//! no window at all, then a blank webview.

use std::future::{poll_fn, Future};
use std::pin::pin;
use std::sync::Mutex;
use std::task::Poll;
use std::time::{Duration, Instant};

use serde::Serialize;
use tauri::{AppHandle, Manager, Runtime, WebviewUrl};
use tokio::sync::Notify;
use url::Url;

use crate::{bundled_url, dlog, log_url, navigation, server, AppState};

/// The bundled unreachable-server page.
pub const OFFLINE_PAGE: &str = "offline.html";

/// How long a first probe may take before the window shows the page in its
/// "Connecting…" state rather than nothing.
const SHOW_CHECKING_AFTER: Duration = Duration::from_millis(1500);

/// How long to wait for a connection (DNS, TCP and TLS). Failing this means
/// the server is out of reach.
const CONNECT_TIMEOUT: Duration = Duration::from_secs(8);

/// How long to wait for the whole answer. Failing this after connecting
/// means the server is up but slow, which the webview can wait for itself.
const ANSWER_TIMEOUT: Duration = Duration::from_secs(15);

const FIRST_RETRY: Duration = Duration::from_secs(2);
const LONGEST_RETRY: Duration = Duration::from_secs(30);

/// The wait before retry number `attempt` (0-based): 2, 4, 8, 16, then 30
/// seconds from there on, the schedule Rocket.Chat's desktop app uses.
pub fn retry_delay(attempt: u32) -> Duration {
    let factor = 1u32.checked_shl(attempt).unwrap_or(u32::MAX);
    FIRST_RETRY.saturating_mul(factor).min(LONGEST_RETRY)
}

/// What one probe request came back with, reduced to what decides it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Probe {
    /// An HTTP response, whatever its status.
    Answered,
    /// No response. `connect` is reqwest's `is_connect` (DNS, TCP, TLS or
    /// proxy), `dns` its `is_dns`, `timeout` its `is_timeout`.
    Failed {
        connect: bool,
        dns: bool,
        timeout: bool,
    },
}

/// Why a server is out of reach, for the page to put in words.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Cause {
    /// The name did not resolve: offline, or a mistyped address.
    Dns,
    /// The connection was refused or failed (TLS included, which is what a
    /// captive portal intercepting `https://` produces).
    Connect,
    /// Nothing answered the connection attempt in time.
    Timeout,
    /// Connected, then the connection ended before any answer.
    Closed,
    /// It answered, but the window could not be sent to it.
    Load,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Verdict {
    Reachable,
    Unreachable(Cause),
}

/// Any HTTP answer means the server is there, a 4xx or 5xx included: a
/// self-hosted deployment may answer `/login` with anything, and what the
/// page then shows is the deployment's business. Only a failure to get an
/// answer means unreachable, and a timeout only when it happened while
/// connecting: a server that accepted the connection and is slow to answer
/// is up, and the webview can wait for it as long as it likes.
pub fn verdict(probe: Probe) -> Verdict {
    match probe {
        Probe::Answered => Verdict::Reachable,
        Probe::Failed {
            connect: true,
            dns: true,
            ..
        } => Verdict::Unreachable(Cause::Dns),
        Probe::Failed {
            connect: true,
            timeout: true,
            ..
        } => Verdict::Unreachable(Cause::Timeout),
        Probe::Failed { connect: true, .. } => Verdict::Unreachable(Cause::Connect),
        Probe::Failed { timeout: true, .. } => Verdict::Reachable,
        Probe::Failed { .. } => Verdict::Unreachable(Cause::Closed),
    }
}

/// Whether `url` is the bundled unreachable-server page.
pub fn is_offline_page(url: &Url) -> bool {
    navigation::is_bundled(url) && url.path() == format!("/{OFFLINE_PAGE}")
}

/// What an attempt does next.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Next {
    /// The server answered: load its start page.
    Open,
    /// It did not, but load the start page anyway: a Service Worker from an
    /// earlier visit may serve the cached app (design §10).
    TryCachedUi,
    /// Show (or keep) the offline page and probe again after the backoff.
    ShowOffline,
    /// The cached app booted, and handles the outage with its own offline
    /// screen: the shell steps aside.
    LeaveToCachedUi,
}

/// After a probe. The cached app is tried once per attempt, on its first
/// probe, and not when the attempt began on the offline page (Try again,
/// `online`): that page is only showing because the cached app did not boot.
pub fn after_probe(verdict: Verdict, attempt: u32, began_on_offline_page: bool) -> Next {
    match verdict {
        Verdict::Reachable => Next::Open,
        Verdict::Unreachable(_) if attempt == 0 && !began_on_offline_page => Next::TryCachedUi,
        Verdict::Unreachable(_) => Next::ShowOffline,
    }
}

/// How loading the start page went while the server was unreachable.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CachedUi {
    /// The frontend never committed: on macOS a failed load fires no
    /// page-load event, so this is what "no worker" looks like there.
    NotCommitted,
    /// It committed, and the document is (or is not) controlled by a
    /// Service Worker. Committing alone proves nothing: WebView2 commits and
    /// finishes its own error page under the frontend's URL.
    Committed { controlled: bool },
}

pub fn after_cached_try(cached: CachedUi) -> Next {
    match cached {
        CachedUi::Committed { controlled: true } => Next::LeaveToCachedUi,
        CachedUi::NotCommitted | CachedUi::Committed { controlled: false } => Next::ShowOffline,
    }
}

/// Run in the frontend's page to ask whether a Service Worker served it.
const CONTROLLER_CHECK: &str = "!!(navigator.serviceWorker && navigator.serviceWorker.controller)";

/// `eval_with_callback` hands back the script's value serialized as JSON;
/// anything but `true` (an error, `null`, no answer) counts as no worker.
pub fn controller_answer(result: &str) -> bool {
    result.trim() == "true"
}

/// How long the start page may take to commit while the server is
/// unreachable. A worker serves from disk; without one, macOS never commits.
const CACHED_UI_COMMIT_WAIT: Duration = Duration::from_secs(3);

/// How long a committed cached app may take to finish loading before it is
/// asked about its worker anyway.
const CACHED_UI_FINISH_WAIT: Duration = Duration::from_secs(10);

/// How long the launch page may take to finish loading before the server is
/// sent to the window anyway.
const LAUNCH_PAGE_WAIT: Duration = Duration::from_secs(2);

/// How long the controller check may take to answer.
const CONTROLLER_CHECK_WAIT: Duration = Duration::from_secs(2);

fn client_builder(connect: Duration, answer: Duration) -> reqwest::ClientBuilder {
    reqwest::Client::builder()
        .connect_timeout(connect)
        .timeout(answer)
        // A redirect is an answer. Following it could fail somewhere else
        // (an identity provider, another host) and call this server down.
        .redirect(reqwest::redirect::Policy::none())
}

async fn probe(client: &reqwest::Client, url: &Url) -> Verdict {
    verdict(match client.get(url.clone()).send().await {
        Ok(_) => Probe::Answered,
        Err(e) => Probe::Failed {
            connect: e.is_connect(),
            dns: e.is_dns(),
            timeout: e.is_timeout(),
        },
    })
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Phase {
    Idle,
    Checking,
    /// The server answered and the window is on its way there. Distinct
    /// from `Idle` so an offline page still showing in the meantime does
    /// not read it as "nothing is running" and start another attempt.
    Opening,
    /// The server did not answer and the window is loading its start page
    /// anyway, to see whether a Service Worker serves the cached app.
    TryingCachedUi,
    Unreachable {
        cause: Cause,
        retry_at: Instant,
    },
}

struct Inner {
    generation: u64,
    window: Option<String>,
    origin: Option<Url>,
    phase: Phase,
    /// The offline page was sent to the window by this attempt, so the
    /// window loading any other page means the person left it.
    shown: bool,
    /// The window shows a fully loaded offline page, so the server can be
    /// opened by `location.replace` and leave no history entry behind.
    page_ready: bool,
    /// The attempt began with the window on a loaded offline page (Try
    /// again, `online`): the cached app already had its chance. Not set by
    /// the launch page, which counts as shown but is no retry.
    began_on_offline_page: bool,
    /// The launch page was sent and has not finished loading. Sending the
    /// server meanwhile would replace it before it ever painted: the launch
    /// screen would fade to a blank webview, which stays blank until the
    /// server's page paints. Once it has loaded, WebKit keeps it on screen
    /// until the server's page has something to show, and `location.replace`
    /// leaves it out of the history.
    launch_page_loading: bool,
    /// The launch page committed (its document replaced the webview's
    /// initial one) while still loading. If it is not loaded in time, the
    /// server can still replace it by `location.replace` from its document.
    launch_page_committed: bool,
    /// While trying the cached app: the frontend committed, and finished.
    cached_committed: bool,
    cached_finished: bool,
}

/// What the offline page shows.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    pub origin: Option<String>,
    /// `idle`, `checking`, `opening` or `unreachable`.
    pub state: &'static str,
    pub cause: Option<Cause>,
    /// Seconds until the next automatic try, while unreachable.
    pub retry_in_secs: Option<u64>,
}

pub struct Connection {
    inner: Mutex<Inner>,
    /// Woken whenever the running attempt is superseded or stopped, so its
    /// task ends at once instead of at its next timer.
    cancel: Notify,
    /// Woken by the frontend's page-load events while the cached app is
    /// being tried.
    loaded: Notify,
}

impl Default for Connection {
    fn default() -> Self {
        Self {
            inner: Mutex::new(Inner {
                generation: 0,
                window: None,
                origin: None,
                phase: Phase::Idle,
                shown: false,
                page_ready: false,
                began_on_offline_page: false,
                launch_page_loading: false,
                launch_page_committed: false,
                cached_committed: false,
                cached_finished: false,
            }),
            cancel: Notify::new(),
            loaded: Notify::new(),
        }
    }
}

impl Connection {
    fn lock(&self) -> std::sync::MutexGuard<'_, Inner> {
        self.inner.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// Start a new attempt to open `origin` in window `label`, superseding
    /// any running one. Returns the attempt's generation.
    fn begin(&self, label: &str, origin: &Url) -> u64 {
        let mut inner = self.lock();
        inner.generation += 1;
        if inner.window.as_deref() != Some(label) {
            inner.page_ready = false;
        }
        inner.window = Some(label.to_string());
        inner.origin = Some(origin.clone());
        inner.phase = Phase::Checking;
        // A window already on the offline page (Try again) keeps it.
        inner.shown = inner.page_ready;
        inner.began_on_offline_page = inner.page_ready;
        // A launch page an earlier attempt was waiting on is this one's only
        // if `launch_page_sent` says so.
        inner.launch_page_loading = false;
        inner.launch_page_committed = false;
        // Woken with the lock still held, like in `stop`.
        self.cancel.notify_waiters();
        inner.generation
    }

    /// Stop the running attempt, if any.
    pub fn stop(&self) {
        let mut inner = self.lock();
        inner.generation += 1;
        inner.phase = Phase::Idle;
        inner.shown = false;
        inner.launch_page_loading = false;
        inner.launch_page_committed = false;
        // Wakes the waiters of earlier generations only. Outside the lock,
        // the wake could land after a newer attempt had registered its own
        // waiter (each is created before its attempt checks the generation
        // under this lock) and end that attempt while it is current.
        self.cancel.notify_waiters();
    }

    /// A page committed in window `label` (`PageLoadEvent::Started`).
    pub fn page_started(&self, label: &str, offline_page: bool, on_frontend: bool) {
        let mut inner = self.lock();
        if inner.window.as_deref() == Some(label) && offline_page && inner.launch_page_loading {
            inner.launch_page_committed = true;
        }
        if inner.window.as_deref() == Some(label)
            && on_frontend
            && inner.phase == Phase::TryingCachedUi
        {
            inner.cached_committed = true;
            drop(inner);
            self.loaded.notify_waiters();
        }
    }

    /// A page finished loading in window `label`. Anything but the offline
    /// page, after this attempt sent the window there, means the person went
    /// elsewhere (Change server…, Back): stop probing for them.
    pub fn page_loaded(&self, label: &str, offline_page: bool, on_frontend: bool) {
        let (leave, cached, launched) = {
            let mut inner = self.lock();
            if inner.window.as_deref() != Some(label) {
                return;
            }
            inner.page_ready = offline_page;
            // Only the launch page's own load ends the wait for it; any
            // other page here means the person left it, which stops the
            // attempt below.
            let launched = offline_page && std::mem::take(&mut inner.launch_page_loading);
            if !offline_page && inner.phase == Phase::Opening {
                // Arrived. An offline page reached later (Back) starts over.
                inner.phase = Phase::Idle;
            }
            let cached = on_frontend && inner.phase == Phase::TryingCachedUi;
            if cached {
                // A finish implies a commit, whether or not one was reported.
                inner.cached_committed = true;
                inner.cached_finished = true;
            }
            (!offline_page && inner.shown, cached, launched)
        };
        if cached || launched {
            self.loaded.notify_waiters();
        }
        if leave {
            self.stop();
        }
    }

    pub fn window_closed(&self, label: &str) {
        let ours = {
            let mut inner = self.lock();
            let ours = inner.window.as_deref() == Some(label);
            if ours {
                inner.window = None;
                inner.page_ready = false;
            }
            ours
        };
        if ours {
            self.stop();
        }
    }

    fn is_current(&self, generation: u64) -> bool {
        self.lock().generation == generation
    }

    fn set_phase(&self, generation: u64, phase: Phase) -> bool {
        let mut inner = self.lock();
        if inner.generation != generation {
            return false;
        }
        inner.phase = phase;
        true
    }

    /// The window was sent to the offline page just before this attempt
    /// began (the launch page on iOS), and has not loaded it yet: count it as
    /// shown, so the attempt does not load it a second time, and so loading
    /// any other page later reads as the person leaving it. It is not a
    /// retry: the cached app still gets its chance.
    fn launch_page_sent(&self, generation: u64) {
        let mut inner = self.lock();
        if inner.generation == generation {
            inner.shown = true;
            inner.launch_page_loading = true;
        }
    }

    /// Wait, for at most `LAUNCH_PAGE_WAIT`, until the launch page this
    /// attempt began on has finished loading; at once when there is none.
    /// `None` when the attempt was superseded or stopped meanwhile. Called
    /// before the window is sent to the server, so the server's page takes
    /// over from a painted launch page rather than from a blank webview.
    async fn launch_page_loaded(&self, generation: u64) -> Option<()> {
        self.launch_page_loaded_within(generation, LAUNCH_PAGE_WAIT)
            .await
    }

    /// `launch_page_loaded` with the wait's limit given. Either way the
    /// launch page is no entry for Back afterwards. A page that has not
    /// loaded in time but has committed counts as the offline page being up
    /// (`page_ready`), so the server replaces its document by
    /// `location.replace`. One that has not even committed never became a
    /// history entry, and `navigate` cancels its load.
    async fn launch_page_loaded_within(&self, generation: u64, limit: Duration) -> Option<()> {
        {
            let inner = self.lock();
            if inner.generation != generation {
                return None;
            }
            if !inner.launch_page_loading {
                return Some(());
            }
        }
        let loaded = self
            .wait_until(generation, limit, |i| !i.launch_page_loading)
            .await?;
        // Waited once: a page that never loads does not hold up later sends.
        let mut inner = self.lock();
        if inner.generation != generation {
            return None;
        }
        if !loaded {
            dlog!(
                "launch page still loading after {limit:?} (committed: {}); opening the server anyway",
                inner.launch_page_committed
            );
            inner.page_ready = inner.launch_page_committed;
        }
        inner.launch_page_loading = false;
        inner.launch_page_committed = false;
        Some(())
    }

    /// Record that this attempt is sending the window to the offline page.
    /// Returns whether it was there already, or `None` if the attempt was
    /// superseded or stopped: a stale attempt must not take that as leave to
    /// show the page over whatever replaced it (the picker).
    fn mark_shown(&self, generation: u64) -> Option<bool> {
        let mut inner = self.lock();
        if inner.generation != generation {
            return None;
        }
        Some(std::mem::replace(&mut inner.shown, true))
    }

    /// Sending the window on failed: it is still on the page it was on, so
    /// `shown` again says whether that is the offline page.
    fn not_shown(&self, generation: u64) {
        let mut inner = self.lock();
        if inner.generation == generation {
            inner.shown = inner.page_ready;
        }
    }

    /// The server answered: end the attempt. Returns whether the window
    /// shows a loaded offline page, or `None` if the attempt was superseded.
    fn finish(&self, generation: u64) -> Option<bool> {
        let mut inner = self.lock();
        if inner.generation != generation {
            return None;
        }
        inner.phase = Phase::Opening;
        inner.shown = false;
        Some(inner.page_ready)
    }

    /// Whether this attempt began with the window on the offline page.
    fn began_on_offline_page(&self, generation: u64) -> bool {
        let inner = self.lock();
        inner.generation == generation && inner.began_on_offline_page
    }

    /// Start loading the start page to try the cached app. Like `finish`,
    /// returns whether a loaded offline page is showing, or `None` if the
    /// attempt was superseded. The window leaves the offline page on
    /// purpose here, so that is not taken as the person leaving it.
    fn try_cached_ui(&self, generation: u64) -> Option<bool> {
        let mut inner = self.lock();
        if inner.generation != generation {
            return None;
        }
        inner.phase = Phase::TryingCachedUi;
        inner.shown = false;
        inner.cached_committed = false;
        inner.cached_finished = false;
        Some(inner.page_ready)
    }

    /// Wait until `reached` holds for the page-load flags (the cached app's,
    /// the launch page's), for at most `limit`. `Some(true)` when it does,
    /// `Some(false)` on timeout, `None` when the attempt was superseded or
    /// stopped.
    async fn wait_until(
        &self,
        generation: u64,
        limit: Duration,
        reached: fn(&Inner) -> bool,
    ) -> Option<bool> {
        let deadline = Instant::now() + limit;
        loop {
            let cancelled = self.cancel.notified();
            let loaded = self.loaded.notified();
            {
                let inner = self.lock();
                if inner.generation != generation {
                    return None;
                }
                if reached(&inner) {
                    return Some(true);
                }
            }
            let left = deadline.saturating_duration_since(Instant::now());
            if left.is_zero() {
                return Some(false);
            }
            // Woken by a page-load event or the deadline: look again either way.
            let _loaded_or_elapsed =
                unless_cancelled(tokio::time::timeout(left, loaded), cancelled).await?;
        }
    }

    /// The cached app booted: end the attempt and leave the window to it.
    fn leave_to_cached_ui(&self, generation: u64) -> bool {
        self.set_phase(generation, Phase::Idle)
    }

    pub fn status(&self) -> Status {
        self.status_at(Instant::now())
    }

    fn status_at(&self, now: Instant) -> Status {
        let inner = self.lock();
        let origin = inner.origin.as_ref().map(server::origin_string);
        match inner.phase {
            Phase::Idle => Status {
                origin,
                state: "idle",
                cause: None,
                retry_in_secs: None,
            },
            Phase::Checking | Phase::TryingCachedUi => Status {
                origin,
                state: "checking",
                cause: None,
                retry_in_secs: None,
            },
            Phase::Opening => Status {
                origin,
                state: "opening",
                cause: None,
                retry_in_secs: None,
            },
            Phase::Unreachable { cause, retry_at } => {
                let left = retry_at.saturating_duration_since(now);
                Status {
                    origin,
                    state: "unreachable",
                    cause: Some(cause),
                    // Rounded up, so the countdown never shows 0 while waiting.
                    retry_in_secs: Some(left.as_millis().div_ceil(1000) as u64),
                }
            }
        }
    }
}

/// `fut`, unless the attempt is cancelled first (`None`).
async fn unless_cancelled<F: Future>(
    fut: F,
    cancelled: tokio::sync::futures::Notified<'_>,
) -> Option<F::Output> {
    let mut fut = pin!(fut);
    let mut cancelled = pin!(cancelled);
    poll_fn(|cx| {
        if cancelled.as_mut().poll(cx).is_ready() {
            return Poll::Ready(None);
        }
        fut.as_mut().poll(cx).map(Some)
    })
    .await
}

/// Open `origin` in window `label` once it answers, showing the offline
/// page while it does not. Creates the window when there is none yet (at
/// launch on the desktop), so a reachable server is its first page and no
/// blank or bundled page sits under it in the history. Every path that sends
/// a window to a server's start page goes through here. Never blocks.
pub fn open<R: Runtime>(app: &AppHandle<R>, label: &str, origin: Url) {
    let generation = app.state::<AppState>().connection.begin(label, &origin);
    spawn(app, label, origin, generation);
}

/// Whether the window opens at launch on the offline page rather than once
/// the first probe answers. On iOS nothing may sit between the native launch
/// screen and a page: a window built after `didFinishLaunching` leaves the
/// screen black until it is (a frame on the simulator), and a webview with
/// no page yet is blank for as long as the server's page takes. The desktop
/// keeps the server as the window's first page, and so would Android, which
/// is not built and has neither the launch page's layout nor the launch
/// screen behind the webview (`configure_ios_webview`).
pub const fn opens_on_launch_page() -> bool {
    cfg!(target_os = "ios")
}

/// Build window `label` and open `origin` in it: at once on the launch page
/// where `opens_on_launch_page`, otherwise as `open` does. Called from
/// `setup`, on the main thread inside `didFinishLaunching` on iOS, so the
/// window exists before the launch screen goes. The server is sent only once
/// the launch page has finished loading (`launch_page_loaded`, at most
/// `LAUNCH_PAGE_WAIT`), so its page takes over from a painted launch page,
/// and it replaces it by `location.replace` (or, if the page never even
/// committed, by a `navigate` that cancels its load), so the launch page is
/// no entry for Back. A server that does not answer is reported on the same page,
/// below the launch screen's logo, which stays where it is.
pub fn launch<R: Runtime>(app: &AppHandle<R>, label: &str, origin: Url) {
    if opens_on_launch_page() {
        match crate::build_window(app, label, WebviewUrl::App(OFFLINE_PAGE.into())) {
            Ok(_) => {
                let connection = &app.state::<AppState>().connection;
                let generation = connection.begin(label, &origin);
                connection.launch_page_sent(generation);
                spawn(app, label, origin, generation);
                return;
            }
            // Without it, as on the desktop: the probe builds the window.
            Err(e) => eprintln!("[wafflebase-desktop] could not open the launch page: {e}"),
        }
    }
    open(app, label, origin);
}

fn spawn<R: Runtime>(app: &AppHandle<R>, label: &str, origin: Url, generation: u64) {
    dlog!("opening {} once it answers", server::origin_string(&origin));
    let app = app.clone();
    let label = label.to_string();
    tauri::async_runtime::spawn(async move {
        run(&app, &label, &origin, generation).await;
    });
}

async fn run<R: Runtime>(app: &AppHandle<R>, label: &str, origin: &Url, generation: u64) {
    let state = app.state::<AppState>();
    let connection = &state.connection;
    let start = server::start_url(origin);
    // The window may be created by this attempt (launch); once it exists,
    // its disappearing means it was closed.
    let mut may_create = app.get_webview_window(label).is_none();
    let client = match client_builder(CONNECT_TIMEOUT, ANSWER_TIMEOUT).build() {
        Ok(client) => client,
        Err(e) => {
            // Without a client there is no way to ask; load it as before.
            dlog!("no HTTP client for the reachability probe ({e}); loading directly");
            if connection.launch_page_loaded(generation).await.is_none() {
                return;
            }
            if connection.finish(generation).is_some() {
                let shown = show(
                    app,
                    label,
                    generation,
                    Page::Server(&start),
                    may_create,
                    false,
                )
                .await;
                // Refused, and with no client there is nothing to probe with:
                // put the page in a state Try again can act on, which starts
                // a fresh attempt.
                if matches!(shown, Shown::Failed) {
                    connection.not_shown(generation);
                    let phase = Phase::Unreachable {
                        cause: Cause::Load,
                        retry_at: Instant::now(),
                    };
                    if connection.set_phase(generation, phase) {
                        show_offline(app, label, connection, generation, &mut may_create).await;
                    }
                }
            }
            return;
        }
    };
    let began_on_offline_page = connection.began_on_offline_page(generation);
    let mut attempt = 0u32;
    loop {
        // Created before the check, so a stop in between still wakes them.
        let cancelled = connection.cancel.notified();
        let cancelled_early = connection.cancel.notified();
        if !connection.is_current(generation) {
            return;
        }
        let mut pending = pin!(probe(&client, &start));
        let verdict = if attempt == 0 {
            // A slow first probe gets the page in its "Connecting…" state,
            // so the window does not sit blank (or on the picker) meanwhile.
            // At launch on iOS the page is already there (`launch`), and
            // shows "Connecting…" from this same moment on its own.
            match unless_cancelled(
                tokio::time::timeout(SHOW_CHECKING_AFTER, &mut pending),
                cancelled_early,
            )
            .await
            {
                None => return,
                Some(Ok(verdict)) => verdict,
                Some(Err(_)) => {
                    if !show_offline(app, label, connection, generation, &mut may_create).await {
                        return;
                    }
                    match unless_cancelled(pending, cancelled).await {
                        Some(verdict) => verdict,
                        None => return,
                    }
                }
            }
        } else {
            match unless_cancelled(pending, cancelled).await {
                Some(verdict) => verdict,
                None => return,
            }
        };
        dlog!("probe of {} -> {verdict:?}", log_url(&start));
        // Both outcomes may send the window to the server's start page next.
        if connection.launch_page_loaded(generation).await.is_none() {
            return;
        }

        let next = after_probe(verdict, attempt, began_on_offline_page);
        let cause = match verdict {
            Verdict::Reachable => {
                let Some(page_ready) = connection.finish(generation) else {
                    return;
                };
                let page = Page::Server(&start);
                match show(app, label, generation, page, may_create, page_ready).await {
                    Shown::Sent | Shown::Gone => return,
                    // Rather than sit at `Opening` with nothing on its way,
                    // back off and ask again, as if it had not answered.
                    Shown::Failed => {
                        connection.not_shown(generation);
                        may_create = false;
                        Cause::Load
                    }
                }
            }
            Verdict::Unreachable(cause) => {
                if next == Next::TryCachedUi {
                    match try_cached_ui(app, label, connection, generation, &start, may_create)
                        .await
                    {
                        None => return,
                        Some(Next::LeaveToCachedUi) => {
                            connection.leave_to_cached_ui(generation);
                            return;
                        }
                        // Not booted: back to the offline page below.
                        Some(_) => may_create = false,
                    }
                }
                cause
            }
        };
        let delay = retry_delay(attempt);
        attempt = attempt.saturating_add(1);
        let phase = Phase::Unreachable {
            cause,
            retry_at: Instant::now() + delay,
        };
        let cancelled = connection.cancel.notified();
        if !connection.set_phase(generation, phase) {
            return;
        }
        if !show_offline(app, label, connection, generation, &mut may_create).await {
            return;
        }
        if unless_cancelled(tokio::time::sleep(delay), cancelled)
            .await
            .is_none()
        {
            return;
        }
        if !connection.set_phase(generation, Phase::Checking) {
            return;
        }
    }
}

/// Send the window to the offline page unless this attempt already did.
/// `false` when the attempt is over: superseded, stopped, or no window to
/// show it in (closed, which already stopped it, or never built). A page
/// the window refused is tried again at the next probe.
async fn show_offline<R: Runtime>(
    app: &AppHandle<R>,
    label: &str,
    connection: &Connection,
    generation: u64,
    may_create: &mut bool,
) -> bool {
    match connection.mark_shown(generation) {
        None => return false,
        Some(true) => return true,
        Some(false) => {}
    }
    match show(app, label, generation, Page::Offline, *may_create, false).await {
        Shown::Gone => false,
        Shown::Sent => {
            *may_create = false;
            true
        }
        Shown::Failed => {
            connection.not_shown(generation);
            *may_create = false;
            true
        }
    }
}

/// Load the start page although the server did not answer, and see whether
/// a Service Worker boots the cached app from it (design §10). `None` when
/// the attempt was superseded or the window is gone.
async fn try_cached_ui<R: Runtime>(
    app: &AppHandle<R>,
    label: &str,
    connection: &Connection,
    generation: u64,
    start: &Url,
    may_create: bool,
) -> Option<Next> {
    let page_ready = connection.try_cached_ui(generation)?;
    match show(
        app,
        label,
        generation,
        Page::Server(start),
        may_create,
        page_ready,
    )
    .await
    {
        Shown::Sent => {}
        Shown::Gone => return None,
        // Still on the page it was on: on to the offline page.
        Shown::Failed => {
            connection.not_shown(generation);
            return Some(Next::ShowOffline);
        }
    }
    let committed = connection
        .wait_until(generation, CACHED_UI_COMMIT_WAIT, |i| i.cached_committed)
        .await?;
    let cached = if committed {
        // Asked once it has finished, or after the wait regardless: a
        // controlled document knows its worker from the moment it commits.
        connection
            .wait_until(generation, CACHED_UI_FINISH_WAIT, |i| i.cached_finished)
            .await?;
        let window = app.get_webview_window(label)?;
        CachedUi::Committed {
            controlled: is_controlled(&window).await,
        }
    } else {
        CachedUi::NotCommitted
    };
    dlog!("cached app tried -> {cached:?}");
    Some(after_cached_try(cached))
}

/// Whether the window's document is controlled by a Service Worker.
async fn is_controlled<R: Runtime>(window: &tauri::WebviewWindow<R>) -> bool {
    let (tx, rx) = tokio::sync::oneshot::channel::<String>();
    // The callback is `Fn`, so the one-shot sender is taken out of a slot.
    let tx = Mutex::new(Some(tx));
    let asked = window.eval_with_callback(CONTROLLER_CHECK, move |result| {
        if let Some(tx) = tx.lock().unwrap_or_else(|e| e.into_inner()).take() {
            let _ = tx.send(result);
        }
    });
    if asked.is_err() {
        return false;
    }
    matches!(
        tokio::time::timeout(CONTROLLER_CHECK_WAIT, rx).await,
        Ok(Ok(result)) if controller_answer(&result)
    )
}

enum Page<'a> {
    Offline,
    Server(&'a Url),
}

/// How sending the window on went.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Shown {
    /// The page is on its way.
    Sent,
    /// The window is there but the navigation could not be started.
    Failed,
    /// No window to show it in (closed, or never built), or the attempt was
    /// superseded or stopped and the window is no longer its to send.
    Gone,
}

/// Send window `label` to `page`, if attempt `generation` is still current.
/// `create` allows building the window when it does not exist yet (launch);
/// otherwise a missing window was closed meanwhile. `replace` opens the
/// server by `location.replace`, for a window showing a loaded offline page,
/// so the page is not left in the history.
async fn show<R: Runtime>(
    app: &AppHandle<R>,
    label: &str,
    generation: u64,
    page: Page<'_>,
    create: bool,
    replace: bool,
) -> Shown {
    if app.get_webview_window(label).is_none() {
        if !create || !app.state::<AppState>().connection.is_current(generation) {
            return Shown::Gone;
        }
        let url = match page {
            Page::Offline => WebviewUrl::App(OFFLINE_PAGE.into()),
            Page::Server(url) => WebviewUrl::External(url.clone()),
        };
        return match crate::build_window(app, label, url) {
            Ok(_) => Shown::Sent,
            Err(e) => {
                eprintln!("[wafflebase-desktop] could not open the window: {e}");
                Shown::Gone
            }
        };
    }
    let (url, replace) = match page {
        Page::Offline => (bundled_url(OFFLINE_PAGE), false),
        Page::Server(url) => (url.clone(), replace),
    };
    // Checked and sent on the main thread, where everything that stops an
    // attempt and sends the window elsewhere runs (menu items, the bundled
    // pages' commands, page loads, window events). Change server… stops the
    // probe and loads the picker in one go there, so this navigation either
    // comes first and is overtaken by the picker, or sees it is stale.
    let (tx, rx) = tokio::sync::oneshot::channel();
    let handle = app.clone();
    let label = label.to_string();
    let dispatched = app.run_on_main_thread(move || {
        let _ = tx.send(send_if_current(&handle, &label, generation, &url, replace));
    });
    if dispatched.is_err() {
        // The event loop is gone: the app is quitting.
        return Shown::Gone;
    }
    rx.await.unwrap_or(Shown::Gone)
}

fn send_if_current<R: Runtime>(
    app: &AppHandle<R>,
    label: &str,
    generation: u64,
    url: &Url,
    replace: bool,
) -> Shown {
    if !app.state::<AppState>().connection.is_current(generation) {
        return Shown::Gone;
    }
    let Some(window) = app.get_webview_window(label) else {
        return Shown::Gone;
    };
    let result = if replace {
        let target =
            serde_json::to_string(url.as_str()).expect("a URL serializes to a JSON string");
        window.eval(format!("location.replace({target})"))
    } else {
        window.navigate(url.clone())
    };
    match result {
        Ok(()) => Shown::Sent,
        Err(e) => {
            dlog!("could not send the window on: {e}");
            Shown::Failed
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn retries_back_off_from_two_to_thirty_seconds() {
        let secs: Vec<u64> = (0..7).map(|a| retry_delay(a).as_secs()).collect();
        assert_eq!(secs, [2, 4, 8, 16, 30, 30, 30]);
        assert_eq!(retry_delay(31), LONGEST_RETRY);
        assert_eq!(retry_delay(u32::MAX), LONGEST_RETRY);
    }

    fn failed(connect: bool, dns: bool, timeout: bool) -> Verdict {
        verdict(Probe::Failed {
            connect,
            dns,
            timeout,
        })
    }

    #[test]
    fn any_answer_is_reachable() {
        assert_eq!(verdict(Probe::Answered), Verdict::Reachable);
    }

    #[test]
    fn only_connection_failures_are_unreachable() {
        assert_eq!(failed(true, true, false), Verdict::Unreachable(Cause::Dns));
        assert_eq!(
            failed(true, false, false),
            Verdict::Unreachable(Cause::Connect)
        );
        assert_eq!(
            failed(true, false, true),
            Verdict::Unreachable(Cause::Timeout)
        );
        // Connected, then slow to answer: up, let the webview wait.
        assert_eq!(failed(false, false, true), Verdict::Reachable);
        // Connected, then closed without answering.
        assert_eq!(
            failed(false, false, false),
            Verdict::Unreachable(Cause::Closed)
        );
    }

    #[test]
    fn an_unreachable_server_gets_one_chance_at_its_cached_app() {
        let down = Verdict::Unreachable(Cause::Dns);
        assert_eq!(after_probe(Verdict::Reachable, 0, false), Next::Open);
        assert_eq!(after_probe(Verdict::Reachable, 3, true), Next::Open);
        assert_eq!(after_probe(down, 0, false), Next::TryCachedUi);
        // Backoff probes, and Try again from the offline page, do not reload
        // a start page that already failed to boot.
        assert_eq!(after_probe(down, 1, false), Next::ShowOffline);
        assert_eq!(after_probe(down, 0, true), Next::ShowOffline);
    }

    #[test]
    fn only_a_controlled_document_counts_as_the_cached_app() {
        assert_eq!(
            after_cached_try(CachedUi::Committed { controlled: true }),
            Next::LeaveToCachedUi
        );
        // WebView2's error page commits under the frontend's URL.
        assert_eq!(
            after_cached_try(CachedUi::Committed { controlled: false }),
            Next::ShowOffline
        );
        // macOS without a worker: no page-load event at all.
        assert_eq!(after_cached_try(CachedUi::NotCommitted), Next::ShowOffline);
        assert!(controller_answer("true"));
        assert!(controller_answer(" true\n"));
        for no in ["false", "null", "", "\"true\"", "undefined"] {
            assert!(!controller_answer(no), "{no}");
        }
    }

    #[test]
    fn trying_the_cached_app_tracks_the_frontend_load() {
        let c = Connection::default();
        let generation = c.begin("main", &origin());
        // The "Connecting…" page was up when the probe failed.
        c.mark_shown(generation);
        c.page_loaded("main", true, false);
        assert_eq!(c.try_cached_ui(generation), Some(true));
        assert_eq!(c.status().state, "checking");
        // Other windows and other origins do not count.
        c.page_started("window-1", false, true);
        c.page_started("main", false, false);
        assert!(!c.lock().cached_committed);
        c.page_started("main", false, true);
        assert!(c.lock().cached_committed);
        assert!(!c.lock().cached_finished);
        // Leaving the offline page for the start page is not leaving it.
        c.page_loaded("main", false, true);
        assert!(c.is_current(generation));
        assert!(c.lock().cached_finished);
        assert!(c.leave_to_cached_ui(generation));
        assert_eq!(c.status().state, "idle");
    }

    #[test]
    fn waiting_on_the_cached_app_ends_on_load_timeout_or_cancel() {
        let c = Connection::default();
        let generation = c.begin("main", &origin());
        c.try_cached_ui(generation);
        let committed = |i: &Inner| i.cached_committed;
        let wait =
            |limit| tauri::async_runtime::block_on(c.wait_until(generation, limit, committed));
        assert_eq!(wait(Duration::from_millis(50)), Some(false));
        std::thread::scope(|s| {
            s.spawn(|| {
                std::thread::sleep(Duration::from_millis(100));
                c.page_started("main", false, true);
            });
            let started = Instant::now();
            assert_eq!(wait(Duration::from_secs(5)), Some(true));
            assert!(started.elapsed() < Duration::from_secs(4));
        });
        c.stop();
        assert_eq!(wait(Duration::from_secs(5)), None);
    }

    #[test]
    fn recognizes_the_offline_page() {
        assert!(is_offline_page(&bundled_url(OFFLINE_PAGE)));
        assert!(!is_offline_page(&bundled_url("index.html")));
        assert!(!is_offline_page(
            &Url::parse("https://wafflebase.io/offline.html").unwrap()
        ));
    }

    fn origin() -> Url {
        Url::parse("https://wafflebase.example.com").unwrap()
    }

    #[test]
    fn a_new_attempt_supersedes_the_running_one() {
        let c = Connection::default();
        let first = c.begin("main", &origin());
        let second = c.begin("main", &origin());
        assert!(!c.is_current(first));
        assert!(c.is_current(second));
        assert!(!c.set_phase(first, Phase::Idle));
        assert_eq!(c.finish(first), None);
        c.stop();
        assert!(!c.is_current(second));
        assert_eq!(c.status().state, "idle");
    }

    #[test]
    fn leaving_the_offline_page_stops_probing() {
        let c = Connection::default();
        let generation = c.begin("main", &origin());
        // Before the page was sent, other loads (the picker) are not leaving.
        c.page_loaded("main", false, true);
        assert!(c.is_current(generation));
        assert_eq!(c.mark_shown(generation), Some(false));
        c.page_loaded("main", true, false);
        // Another window's load is not this one's.
        c.page_loaded("window-1", false, true);
        assert!(c.is_current(generation));
        c.page_loaded("main", false, true);
        assert!(!c.is_current(generation));
    }

    #[test]
    fn try_again_keeps_the_page_it_is_on() {
        let c = Connection::default();
        let first = c.begin("main", &origin());
        c.mark_shown(first);
        c.page_loaded("main", true, false);
        let second = c.begin("main", &origin());
        assert_eq!(
            c.mark_shown(second),
            Some(true),
            "already on the offline page"
        );
        assert!(c.began_on_offline_page(second));
        assert_eq!(c.finish(second), Some(true));
        // A new attempt in another window does not inherit the page.
        let third = c.begin("window-1", &origin());
        assert_eq!(c.mark_shown(third), Some(false));
    }

    /// Change server… just as a slow first probe is about to show the
    /// "Connecting…" page: the menu stops the attempt and clears `shown`, and
    /// the old attempt must read that as "stale", not as "not shown yet", or
    /// it would replace the picker with the offline page.
    #[test]
    fn a_stopped_attempt_is_not_told_to_show_the_page() {
        let c = Connection::default();
        let generation = c.begin("main", &origin());
        c.stop();
        assert_eq!(c.mark_shown(generation), None);
        assert!(!c.lock().shown);
        // The current attempt still may.
        let current = c.begin("main", &origin());
        assert_eq!(c.mark_shown(current), Some(false));
    }

    /// A window that refused a navigation is still where it was, so the next
    /// probe shows the page again, or does not if the page is already up.
    #[test]
    fn a_refused_navigation_is_not_counted_as_shown() {
        let c = Connection::default();
        let generation = c.begin("main", &origin());
        assert_eq!(c.mark_shown(generation), Some(false));
        c.not_shown(generation);
        assert_eq!(c.mark_shown(generation), Some(false));
        // Refused while leaving a loaded offline page for the server.
        c.page_loaded("main", true, false);
        assert_eq!(c.finish(generation), Some(true));
        c.not_shown(generation);
        assert_eq!(c.mark_shown(generation), Some(true));
        // A stale attempt changes nothing.
        c.stop();
        c.not_shown(generation);
        assert!(!c.lock().shown);
    }

    /// On iOS the window opens on the offline page before the first probe
    /// (`launch`). That page counts as shown, so the attempt does not load it
    /// again, but not as Try again, so the cached app still gets its chance;
    /// once it has loaded, the server replaces it in the history.
    #[test]
    fn the_launch_page_is_shown_but_is_no_retry() {
        let c = Connection::default();
        let generation = c.begin("main", &origin());
        c.launch_page_sent(generation);
        assert!(!c.began_on_offline_page(generation));
        assert_eq!(
            after_probe(
                Verdict::Unreachable(Cause::Dns),
                0,
                c.began_on_offline_page(generation)
            ),
            Next::TryCachedUi
        );
        assert_eq!(c.mark_shown(generation), Some(true), "not loaded twice");
        // Not loaded yet: the server would be sent by `navigate`.
        assert_eq!(c.try_cached_ui(generation), Some(false));
        let generation = c.begin("main", &origin());
        c.launch_page_sent(generation);
        c.page_loaded("main", true, false);
        assert_eq!(c.finish(generation), Some(true), "by location.replace");
        // A Try again from the loaded page is a retry.
        let again = c.begin("main", &origin());
        assert!(c.began_on_offline_page(again));
        // A stale attempt marks nothing.
        c.stop();
        c.launch_page_sent(again);
        assert!(!c.lock().shown);
    }

    /// A server that answers before the launch page has loaded waits for it:
    /// sent at once, it would replace a page that never painted, and the
    /// launch screen would fade to a blank webview (seen on the simulator,
    /// where a local server answered in 20 ms). Once loaded, the page is
    /// replaced rather than left in the history.
    #[test]
    fn the_server_waits_for_the_launch_page_to_load() {
        let c = Connection::default();
        let generation = c.begin("main", &origin());
        c.launch_page_sent(generation);
        let wait = || tauri::async_runtime::block_on(c.launch_page_loaded(generation));
        std::thread::scope(|s| {
            s.spawn(|| {
                std::thread::sleep(Duration::from_millis(100));
                // Another window's load does not count.
                c.page_loaded("window-1", true, false);
                std::thread::sleep(Duration::from_millis(100));
                c.page_loaded("main", true, false);
            });
            let started = Instant::now();
            assert_eq!(wait(), Some(()));
            let waited = started.elapsed();
            assert!(waited >= Duration::from_millis(150), "{waited:?}");
            assert!(waited < LAUNCH_PAGE_WAIT, "{waited:?}");
        });
        assert_eq!(c.finish(generation), Some(true), "by location.replace");
        // Loaded already, or never a launch page: no wait at all.
        let started = Instant::now();
        assert_eq!(wait(), Some(()));
        let again = c.begin("main", &origin());
        assert_eq!(
            tauri::async_runtime::block_on(c.launch_page_loaded(again)),
            Some(())
        );
        assert!(started.elapsed() < Duration::from_millis(500));
    }

    /// Change server… on the launch page while the server is waiting for it
    /// ends the wait at once, and the stale attempt sends nothing.
    #[test]
    fn stopping_ends_the_wait_for_the_launch_page() {
        let c = Connection::default();
        let generation = c.begin("main", &origin());
        c.launch_page_sent(generation);
        std::thread::scope(|s| {
            s.spawn(|| {
                std::thread::sleep(Duration::from_millis(100));
                c.stop();
            });
            let started = Instant::now();
            assert_eq!(
                tauri::async_runtime::block_on(c.launch_page_loaded(generation)),
                None
            );
            assert!(started.elapsed() < LAUNCH_PAGE_WAIT);
        });
    }

    /// The picker reached from the launch page (Change server…) stops the
    /// probe that page was waiting on.
    #[test]
    fn leaving_the_launch_page_stops_probing() {
        let c = Connection::default();
        let generation = c.begin("main", &origin());
        c.launch_page_sent(generation);
        c.page_loaded("main", true, false);
        assert!(c.is_current(generation));
        c.page_loaded("main", false, false);
        assert!(!c.is_current(generation));
    }

    /// Only iOS has the launch page's layout and the launch screen behind
    /// the webview; Android, never built, would get a bare offline page.
    #[test]
    fn only_ios_opens_on_the_launch_page() {
        assert_eq!(opens_on_launch_page(), cfg!(target_os = "ios"));
    }

    /// A launch wait that a new attempt or a stop superseded does not hold
    /// up the next attempt's send.
    #[test]
    fn a_superseded_launch_wait_does_not_stall_the_next_attempt() {
        let c = Connection::default();
        let first = c.begin("main", &origin());
        c.launch_page_sent(first);
        let again = c.begin("main", &origin());
        let started = Instant::now();
        assert_eq!(
            tauri::async_runtime::block_on(c.launch_page_loaded(again)),
            Some(())
        );
        let launched = c.begin("main", &origin());
        c.launch_page_sent(launched);
        c.stop();
        let after_stop = c.begin("main", &origin());
        assert_eq!(
            tauri::async_runtime::block_on(c.launch_page_loaded(after_stop)),
            Some(())
        );
        assert!(started.elapsed() < Duration::from_millis(500));
    }

    /// Only the launch page's own load ends the wait for it: a commit or a
    /// load of anything else in the window does not.
    #[test]
    fn only_the_launch_page_ends_the_wait_for_it() {
        let c = Connection::default();
        let generation = c.begin("main", &origin());
        c.launch_page_sent(generation);
        c.page_started("main", false, true);
        c.page_loaded("window-1", true, false);
        assert!(c.lock().launch_page_loading);
        c.page_started("main", true, false);
        assert!(c.lock().launch_page_loading, "committed is not loaded");
        c.page_loaded("main", true, false);
        assert!(!c.lock().launch_page_loading);
    }

    /// A launch page that never finishes loading in time still leaves no
    /// entry for Back: committed, its document runs `location.replace`;
    /// never committed, it never became an entry, and `navigate` cancels it.
    #[test]
    fn a_launch_page_that_never_loads_is_still_replaced() {
        let wait = |c: &Connection, generation| {
            tauri::async_runtime::block_on(
                c.launch_page_loaded_within(generation, Duration::from_millis(50)),
            )
        };
        let c = Connection::default();
        let generation = c.begin("main", &origin());
        c.launch_page_sent(generation);
        c.page_started("main", true, false);
        assert_eq!(wait(&c, generation), Some(()));
        assert_eq!(c.finish(generation), Some(true), "by location.replace");

        let c = Connection::default();
        let generation = c.begin("main", &origin());
        c.launch_page_sent(generation);
        assert_eq!(wait(&c, generation), Some(()));
        assert_eq!(c.finish(generation), Some(false), "by navigate");
    }

    /// `wait_until` checks its condition after creating its `Notified`s and
    /// only then polls them. A `notify_waiters` in between must still wake
    /// it, which tokio guarantees from creation on (no `enable` needed).
    #[test]
    fn a_wake_between_the_check_and_the_wait_is_not_lost() {
        let notify = Notify::new();
        tauri::async_runtime::block_on(async {
            let notified = notify.notified();
            notify.notify_waiters();
            assert!(tokio::time::timeout(Duration::from_secs(1), notified)
                .await
                .is_ok());
        });
    }

    #[test]
    fn an_answer_reads_as_opening_until_the_server_loads() {
        let c = Connection::default();
        let generation = c.begin("main", &origin());
        c.mark_shown(generation);
        c.page_loaded("main", true, false);
        assert_eq!(c.finish(generation), Some(true));
        // The offline page, still showing, must not start another attempt.
        assert_eq!(c.status().state, "opening");
        c.page_loaded("main", false, true);
        assert_eq!(c.status().state, "idle");
    }

    #[test]
    fn closing_the_window_stops_probing() {
        let c = Connection::default();
        let generation = c.begin("main", &origin());
        c.window_closed("window-1");
        assert!(c.is_current(generation));
        c.window_closed("main");
        assert!(!c.is_current(generation));
    }

    #[test]
    fn status_counts_down_to_the_next_try() {
        let c = Connection::default();
        let generation = c.begin("main", &origin());
        let status = c.status();
        assert_eq!(status.state, "checking");
        assert_eq!(
            status.origin.as_deref(),
            Some("https://wafflebase.example.com")
        );
        let now = Instant::now();
        assert!(c.set_phase(
            generation,
            Phase::Unreachable {
                cause: Cause::Dns,
                retry_at: now + Duration::from_millis(3200),
            },
        ));
        let status = c.status_at(now);
        assert_eq!(status.state, "unreachable");
        assert_eq!(status.cause, Some(Cause::Dns));
        assert_eq!(status.retry_in_secs, Some(4));
        assert_eq!(
            c.status_at(now + Duration::from_secs(10)).retry_in_secs,
            Some(0)
        );
        assert_eq!(
            serde_json::to_value(c.status_at(now)).unwrap(),
            serde_json::json!({
                "origin": "https://wafflebase.example.com",
                "state": "unreachable",
                "cause": "dns",
                "retryInSecs": 4,
            })
        );
        // offline.js has words for each cause.
        assert_eq!(serde_json::to_value(Cause::Load).unwrap(), "load");
    }

    fn test_client(answer: Duration) -> reqwest::Client {
        // No proxy: a proxy set in the environment would answer for these
        // loopback addresses itself.
        client_builder(Duration::from_secs(5), answer)
            .no_proxy()
            .build()
            .unwrap()
    }

    fn run_probe(url: &str, answer: Duration) -> Verdict {
        let url = Url::parse(url).unwrap();
        tauri::async_runtime::block_on(async move { probe(&test_client(answer), &url).await })
    }

    /// A server that answers every request with `status` and `headers`.
    fn answering(status: u16, headers: &[(&str, &str)]) -> (String, std::thread::JoinHandle<()>) {
        let server = tiny_http::Server::http("127.0.0.1:0").unwrap();
        let port = server.server_addr().to_ip().unwrap().port();
        let headers: Vec<tiny_http::Header> = headers
            .iter()
            .map(|(k, v)| tiny_http::Header::from_bytes(k.as_bytes(), v.as_bytes()).unwrap())
            .collect();
        let handle = std::thread::spawn(move || {
            if let Ok(Some(request)) = server.recv_timeout(Duration::from_secs(5)) {
                let mut response = tiny_http::Response::empty(status);
                for h in headers {
                    response.add_header(h);
                }
                let _ = request.respond(response);
            }
        });
        (format!("http://127.0.0.1:{port}/login"), handle)
    }

    #[test]
    fn an_error_status_is_still_an_answer() {
        let (url, handle) = answering(503, &[]);
        assert_eq!(run_probe(&url, Duration::from_secs(5)), Verdict::Reachable);
        handle.join().unwrap();
    }

    #[test]
    fn a_redirect_is_an_answer_and_is_not_followed() {
        // Following it would hit a port nobody listens on.
        let dead = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let target = format!("http://127.0.0.1:{}/", dead.local_addr().unwrap().port());
        drop(dead);
        let (url, handle) = answering(302, &[("Location", &target)]);
        assert_eq!(run_probe(&url, Duration::from_secs(5)), Verdict::Reachable);
        handle.join().unwrap();
    }

    #[test]
    fn a_refused_connection_is_unreachable() {
        // A free port below every OS's ephemeral range (Linux starts at
        // 32768, macOS and Windows at 49152). A freed ephemeral port could go
        // to a test running alongside that binds `:0` and accepts without
        // answering, which reads as a slow server.
        let port = (20000..21000)
            .find(|&p| std::net::TcpListener::bind(("127.0.0.1", p)).is_ok())
            .expect("no free port in 20000..21000");
        assert_eq!(
            run_probe(
                &format!("http://127.0.0.1:{port}/login"),
                Duration::from_secs(5)
            ),
            Verdict::Unreachable(Cause::Connect)
        );
    }

    #[test]
    fn a_slow_answer_is_reachable() {
        // The kernel completes the handshake from the backlog; nothing ever
        // answers.
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        assert_eq!(
            run_probe(
                &format!("http://127.0.0.1:{port}/login"),
                Duration::from_millis(300)
            ),
            Verdict::Reachable
        );
        drop(listener);
    }

    #[test]
    fn cancelling_ends_a_wait_at_once() {
        let c = Connection::default();
        tauri::async_runtime::block_on(async {
            let cancelled = c.cancel.notified();
            c.stop();
            let started = Instant::now();
            let waited =
                unless_cancelled(tokio::time::sleep(Duration::from_secs(30)), cancelled).await;
            assert!(waited.is_none());
            assert!(started.elapsed() < Duration::from_secs(5));
        });
    }
}
