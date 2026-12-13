//! The iOS share extension's credential: a share token the signed-in page
//! mints and the shell keeps in the Keychain, where the extension, a
//! separate process without the webview's cookies, reads it. See
//! `docs/design/ios-share-extension.md`.
//!
//! - **The direction is native → page**, as for the APNs token (`push.rs`):
//!   the remote origin still gets no IPC. After a frontend page load in the
//!   main window, the shell calls
//!   `window.__WAFFLEBASE_SHARE__?.mintToken(deviceId)` in the page world
//!   (`MINT_SCRIPT`) and writes what it answers to the Keychain item.
//! - **When.** The frontend routes on the client and the app opens a server
//!   on `/login` (`server::start_url`), which sends a signed-in user on
//!   without a page load. So, as push does, the window's URL is polled for
//!   a while after the load (`action_for`): a signed-in page always mints;
//!   a window that stays on `/login` deletes the item. A page without the
//!   global (signed out, or not yet set up) answers null; the shell asks
//!   once more a few seconds later, then waits for the next page load.
//! - **What is kept** (`Credentials`): `{ server, backend, token, expiresAt,
//!   mintedAt, user: { name, email } }` in one generic-password item,
//!   service `io.wafflebase.share`, account `credentials`, in the App
//!   Group's access group, readable after first unlock. The app is signed in
//!   to one server at a time, so a new server's token replaces the item.
//! - **Every signed-in page load mints.** The item's dates say nothing of
//!   whether the server still honours the token, or whose it is: a sign-out
//!   the shell did not see (the user signed back in within the polling, or
//!   the app was killed) leaves a revoked token, or the previous account's,
//!   that looks fresh. A sign-in always ends in a full page load (the
//!   handoff page's POST answers 303 to the frontend), so minting on every
//!   one replaces the item right after any sign-in, an account switch
//!   included. Minting revokes the device's earlier tokens on the server,
//!   so live tokens do not pile up; the SPA routes on the client, so full
//!   loads are rare, and `Gate` runs one mint at a time and folds a burst of
//!   loads into at most one more (the route allows 20 a minute per user).
//! - **What is refused** (`accept`): an answer whose token is not a `wfs_`
//!   token, or whose backend is not an http(s) URL on the server's own site
//!   (`same_site`). The page world is the frontend's own, so a server can
//!   only hand the shell a token for itself, and a script injected into its
//!   page cannot point the extension's uploads at a host of its choosing.
//! - **`deviceId`** is a random UUID the shell makes once and keeps in the
//!   same access group (account `device-id`). Minting for it revokes that
//!   user's earlier tokens for the device on the server.
//!
//! The native half is `ios.rs`. The pure rules below are compiled for host
//! tests too.

#[cfg(target_os = "ios")]
mod ios;

use std::sync::atomic::{AtomicBool, Ordering};

use serde::{Deserialize, Serialize};
use url::Url;

/// The Keychain item's service, shared with the extension.
pub(crate) const SERVICE: &str = "io.wafflebase.share";
/// The account of the item holding `Credentials`.
pub(crate) const CREDENTIALS_ACCOUNT: &str = "credentials";
/// The account of the item holding the device id.
pub(crate) const DEVICE_ID_ACCOUNT: &str = "device-id";
/// The App Group both the app and the extension are entitled to, which iOS
/// also accepts as a Keychain access group.
pub(crate) const ACCESS_GROUP: &str = "group.io.wafflebase.app";

/// What every share token starts with (`wfs_` + base64url).
const TOKEN_PREFIX: &str = "wfs_";

const DAY: i64 = 24 * 60 * 60;

/// The page-world function body `WKWebView callAsyncJavaScript` runs, with
/// `deviceId` passed as an argument, never spliced in. The grant comes back
/// as a JSON string, so the native side reads one `NSString` instead of
/// WebKit's conversion of an object.
pub(crate) const MINT_SCRIPT: &str = "const grant = \
     await window.__WAFFLEBASE_SHARE__?.mintToken(deviceId) ?? null; \
     return grant === null ? null : JSON.stringify(grant);";

/// The Keychain item the extension reads, as JSON.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Credentials {
    /// The frontend origin that minted it (`https://host[:port]`).
    pub server: String,
    /// The backend API base the extension calls, as the page named it.
    pub backend: String,
    /// `wfs_…`.
    pub token: String,
    /// RFC 3339 UTC, whole seconds (`2026-12-11T09:30:00Z`).
    pub expires_at: String,
    /// RFC 3339 UTC, whole seconds.
    pub minted_at: String,
    pub user: User,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub(crate) struct User {
    pub name: String,
    pub email: String,
}

/// What `mintToken` resolves to (frontend `src/api/share-tokens.ts`).
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Grant {
    token: String,
    expires_at: String,
    backend: String,
    user: User,
}

/// Why an answer from the page was not kept.
#[derive(Debug, PartialEq, Eq)]
pub(crate) enum Refusal {
    /// Not JSON of the grant's shape.
    Malformed,
    /// The token is not `wfs_` + base64url.
    Token,
    /// The backend is not an http(s) URL with a host.
    Backend,
    /// The backend is not on the server's site (`same_site`), or is plain
    /// http off loopback.
    Site,
    /// `expiresAt` is not an RFC 3339 time, or not in the future.
    Expiry,
}

/// What the main window's page calls for.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Action {
    /// A signed-in page of the chosen server: mint, whatever the item holds.
    Mint,
    /// The sign-in page: nobody is signed in, the item goes.
    Delete,
    /// Not on the chosen server's frontend: leave the item alone.
    Ignore,
}

/// The action for the main window's page at `url`, with `frontend` the
/// chosen server's frontend origin.
pub(crate) fn action_for(url: &Url, frontend: &Url) -> Action {
    if url.origin() != frontend.origin() {
        Action::Ignore
    } else if url.path() == "/login" || url.path().starts_with("/login/") {
        Action::Delete
    } else {
        Action::Mint
    }
}

/// The item's `server` for `frontend`: its origin, no trailing slash.
pub(crate) fn server_of(frontend: &Url) -> String {
    crate::server::origin_string(frontend)
}

/// Runs one round of work at a time and folds requests that arrive during
/// a round into at most one more round. A requester calls `request` and
/// starts a worker when it answers true; the worker runs a round for each
/// `next` that answers true. No request is lost: one that arrives while the
/// worker is finishing either is seen by `next` or starts a new worker.
pub(crate) struct Gate {
    running: AtomicBool,
    pending: AtomicBool,
}

impl Gate {
    pub(crate) const fn new() -> Self {
        Self {
            running: AtomicBool::new(false),
            pending: AtomicBool::new(false),
        }
    }

    /// Ask for a round; true when the caller must start the worker.
    pub(crate) fn request(&self) -> bool {
        self.pending.store(true, Ordering::SeqCst);
        !self.running.swap(true, Ordering::SeqCst)
    }

    /// Whether the worker runs another round; once false, it must stop.
    pub(crate) fn next(&self) -> bool {
        loop {
            if self.pending.swap(false, Ordering::SeqCst) {
                return true;
            }
            self.running.store(false, Ordering::SeqCst);
            // A request between the swap and the store saw the worker
            // running and started none: take it back up, unless a new
            // worker already has.
            if !self.pending.load(Ordering::SeqCst) || self.running.swap(true, Ordering::SeqCst) {
                return false;
            }
        }
    }
}

/// The item to keep for the page's answer `json`, minted for `server` at
/// `now`, or why the answer is refused.
pub(crate) fn accept(json: &str, server: &str, now: i64) -> Result<Credentials, Refusal> {
    let grant: Grant = serde_json::from_str(json).map_err(|_| Refusal::Malformed)?;
    let body = grant
        .token
        .strip_prefix(TOKEN_PREFIX)
        .ok_or(Refusal::Token)?;
    if body.is_empty()
        || !body
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
    {
        return Err(Refusal::Token);
    }
    let backend = Url::parse(&grant.backend).map_err(|_| Refusal::Backend)?;
    if !matches!(backend.scheme(), "http" | "https") || backend.host().is_none() {
        return Err(Refusal::Backend);
    }
    if !Url::parse(server).is_ok_and(|server| same_site(&backend, &server)) {
        return Err(Refusal::Site);
    }
    let expires = parse_rfc3339(&grant.expires_at).ok_or(Refusal::Expiry)?;
    if expires <= now {
        return Err(Refusal::Expiry);
    }
    Ok(Credentials {
        server: server.to_owned(),
        backend: grant.backend,
        token: grant.token,
        expires_at: format_rfc3339(expires),
        minted_at: format_rfc3339(now),
        user: grant.user,
    })
}

/// Whether the extension may send `server`'s token to `backend`: the two are
/// on one site, as far as the shell can tell without the Public Suffix List.
///
/// - **Scheme.** `https`, or `http` only when both hosts are loopback
///   (`crate::server::is_loopback_host`, the rule the server picker applies),
///   so an https server never hands its token to plain http.
/// - **Host.** Both loopback (`localhost:5173` with `localhost:3000`); or the
///   same IP literal; or the same domain, or one domain a subdomain of the
///   other where the shorter has at least two labels (`wafflebase.io` with
///   `api.wafflebase.io`). Ports never matter.
///
/// The true boundary is the registrable domain, which needs the Public
/// Suffix List. Matching on the last two labels instead would err toward
/// accepting: under a multi-label suffix (`co.uk`, `vercel.app`)
/// `a.example.co.uk` and `evil.co.uk` share `co.uk`. Requiring one host to
/// contain the other errs toward refusing: the shorter host is the shared
/// part, and a host serving a frontend or an API is not itself a public
/// suffix. The cost is siblings: `app.example.com` with `api.example.com`,
/// or `a.example.co.uk` with `b.example.co.uk`, are one site but refused,
/// so such a deployment's app keeps no share token.
pub(crate) fn same_site(backend: &Url, server: &Url) -> bool {
    use crate::server::is_loopback_host;
    use url::Host;

    let loopback = is_loopback_host(backend.host()) && is_loopback_host(server.host());
    match backend.scheme() {
        "https" => {}
        "http" if loopback => {}
        _ => return false,
    }
    if loopback {
        return true;
    }
    match (backend.host(), server.host()) {
        (Some(Host::Domain(backend)), Some(Host::Domain(server))) => {
            let backend = backend.trim_end_matches('.').to_ascii_lowercase();
            let server = server.trim_end_matches('.').to_ascii_lowercase();
            let within = |long: &str, short: &str| {
                short.contains('.') && long.ends_with(&format!(".{short}"))
            };
            backend == server || within(&backend, &server) || within(&server, &backend)
        }
        (Some(Host::Ipv4(a)), Some(Host::Ipv4(b))) => a == b,
        (Some(Host::Ipv6(a)), Some(Host::Ipv6(b))) => a == b,
        _ => false,
    }
}

/// A version 4 UUID, lowercase and hyphenated, from 16 random bytes.
pub(crate) fn device_id_from(mut bytes: [u8; 16]) -> String {
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    let hex = hex::encode(bytes);
    format!(
        "{}-{}-{}-{}-{}",
        &hex[..8],
        &hex[8..12],
        &hex[12..16],
        &hex[16..20],
        &hex[20..]
    )
}

/// Whether a stored device id is one `device_id_from` could have made.
pub(crate) fn is_device_id(id: &str) -> bool {
    id.len() == 36
        && id.char_indices().all(|(i, c)| match i {
            8 | 13 | 18 | 23 => c == '-',
            _ => c.is_ascii_hexdigit() && !c.is_ascii_uppercase(),
        })
}

/// Unix seconds for an RFC 3339 time (`2026-12-11T09:30:00.000Z`,
/// `…+09:00`), fractions dropped.
pub(crate) fn parse_rfc3339(s: &str) -> Option<i64> {
    let b = s.as_bytes();
    let num = |range: std::ops::Range<usize>| -> Option<i64> {
        let digits = b.get(range)?;
        if !digits.iter().all(u8::is_ascii_digit) {
            return None;
        }
        std::str::from_utf8(digits).ok()?.parse().ok()
    };
    if b.len() < 20
        || b[4] != b'-'
        || b[7] != b'-'
        || !matches!(b[10], b'T' | b't')
        || b[13] != b':'
        || b[16] != b':'
    {
        return None;
    }
    let (year, month, day) = (num(0..4)?, num(5..7)?, num(8..10)?);
    let (hour, minute, second) = (num(11..13)?, num(14..16)?, num(17..19)?);
    if !(1..=12).contains(&month)
        || day < 1
        || day > days_in_month(year, month)
        || hour > 23
        || minute > 59
        || second > 60
    {
        return None;
    }
    let mut rest = &s[19..];
    if let Some(fraction) = rest.strip_prefix('.') {
        let digits = fraction.bytes().take_while(u8::is_ascii_digit).count();
        if digits == 0 {
            return None;
        }
        rest = &fraction[digits..];
    }
    let offset = match rest.as_bytes() {
        [b'Z' | b'z'] => 0,
        [sign @ (b'+' | b'-'), _, _, b':', _, _] => {
            let rb = rest.as_bytes();
            let digits = |i: usize| -> Option<i64> {
                let pair = rb.get(i..i + 2)?;
                pair.iter()
                    .all(u8::is_ascii_digit)
                    .then(|| i64::from((pair[0] - b'0') * 10 + (pair[1] - b'0')))
            };
            let (h, m) = (digits(1)?, digits(4)?);
            if h > 23 || m > 59 {
                return None;
            }
            let minutes = h * 60 + m;
            if *sign == b'+' {
                minutes * 60
            } else {
                -minutes * 60
            }
        }
        _ => return None,
    };
    let days = days_from_civil(year, month, day);
    Some(days * DAY + hour * 3600 + minute * 60 + second - offset)
}

/// `YYYY-MM-DDTHH:MM:SSZ` for Unix seconds.
pub(crate) fn format_rfc3339(secs: i64) -> String {
    let (days, rem) = (secs.div_euclid(DAY), secs.rem_euclid(DAY));
    let (year, month, day) = civil_from_days(days);
    format!(
        "{year:04}-{month:02}-{day:02}T{:02}:{:02}:{:02}Z",
        rem / 3600,
        rem % 3600 / 60,
        rem % 60
    )
}

fn days_in_month(year: i64, month: i64) -> i64 {
    match month {
        2 if year % 4 == 0 && (year % 100 != 0 || year % 400 == 0) => 29,
        2 => 28,
        4 | 6 | 9 | 11 => 30,
        _ => 31,
    }
}

/// Days since 1970-01-01 (Howard Hinnant's `days_from_civil`).
fn days_from_civil(year: i64, month: i64, day: i64) -> i64 {
    let y = if month <= 2 { year - 1 } else { year };
    let era = y.div_euclid(400);
    let yoe = y - era * 400;
    let mp = (month + 9) % 12;
    let doy = (153 * mp + 2) / 5 + day - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146_097 + doe - 719_468
}

/// The inverse of `days_from_civil`.
fn civil_from_days(days: i64) -> (i64, i64, i64) {
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = doy - (153 * mp + 2) / 5 + 1;
    let month = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = yoe + era * 400 + i64::from(month <= 2);
    (year, month, day)
}

#[cfg(target_os = "ios")]
pub(crate) use native::frontend_loaded;

/// The Tauri half: when to poll, mint, write and delete.
#[cfg(target_os = "ios")]
mod native {
    use std::time::{Duration, SystemTime, UNIX_EPOCH};

    use tauri::{Manager, Runtime, WebviewWindow};
    use url::Url;

    use super::ios::{self, Accessible, Answer};
    use super::{
        accept, action_for, device_id_from, is_device_id, server_of, Action, Credentials, Gate,
        CREDENTIALS_ACCOUNT, DEVICE_ID_ACCOUNT,
    };
    use crate::{dlog, AppState};

    /// How often the window's URL is read after a frontend page load, and
    /// how many times, as push does (`push.rs`): the frontend sends a
    /// signed-in user off `/login` once its session check answers.
    const POLL: Duration = Duration::from_secs(2);
    const POLLS: u32 = 10;
    /// How long after a null answer the page is asked once more.
    const RETRY_AFTER: Duration = Duration::from_secs(3);
    /// How long an answer may take: a page that navigates away mid-call
    /// fails it, but a webview torn down may never call back.
    const ANSWER_TIMEOUT: Duration = Duration::from_secs(30);

    /// One poll at a time: two mints racing would leave the item holding
    /// whichever token the server revoked when the other was minted. A load
    /// that finishes mid-poll runs one more poll after it, so the item is
    /// replaced after the latest sign-in, however many loads came at once.
    static GATE: Gate = Gate::new();

    /// The main window finished loading a page of the chosen server's
    /// frontend (`frontend`).
    pub fn frontend_loaded<R: Runtime>(window: &WebviewWindow<R>, frontend: &Url) {
        if !GATE.request() {
            return;
        }
        let window = window.clone();
        let frontend = frontend.clone();
        tauri::async_runtime::spawn(async move {
            while GATE.next() {
                follow(&window, &frontend).await;
            }
        });
    }

    /// Poll the window until it shows a signed-in page (mint) or stays on
    /// `/login` (delete).
    async fn follow<R: Runtime>(window: &WebviewWindow<R>, frontend: &Url) {
        for _ in 0..POLLS {
            tokio::time::sleep(POLL).await;
            match current_action(window, frontend) {
                Action::Ignore => return,
                Action::Mint => return refresh(window, frontend).await,
                Action::Delete => {}
            }
        }
        delete();
    }

    /// What the main window's page calls for now; `Ignore` once the chosen
    /// server changed.
    fn current_action<R: Runtime>(window: &WebviewWindow<R>, frontend: &Url) -> Action {
        let same_server = window
            .state::<AppState>()
            .frontend()
            .is_some_and(|f| f.origin() == frontend.origin());
        match window.url() {
            Ok(url) if same_server => action_for(&url, frontend),
            _ => Action::Ignore,
        }
    }

    /// Mint a token for the signed-in page and keep it, whatever the item
    /// holds: it may be revoked, or another account's.
    async fn refresh<R: Runtime>(window: &WebviewWindow<R>, frontend: &Url) {
        let server = server_of(frontend);
        let Some(device_id) = device_id() else {
            return;
        };
        for attempt in 0..2 {
            if attempt > 0 {
                tokio::time::sleep(RETRY_AFTER).await;
                match current_action(window, frontend) {
                    Action::Mint => {}
                    Action::Delete => return delete(),
                    Action::Ignore => return,
                }
            }
            match mint(window, &device_id).await {
                Answer::Absent => dlog!("share: the page minted no token"),
                Answer::Failed(reason) => {
                    dlog!("share: minting failed: {reason}");
                    return;
                }
                Answer::Grant(json) => {
                    match accept(&json, &server, now()) {
                        Ok(credentials) if current_action(window, frontend) == Action::Mint => {
                            write(&credentials)
                        }
                        Ok(_) => dlog!("share: the page changed while minting; token dropped"),
                        Err(refusal) => dlog!("share: refused the page's answer: {refusal:?}"),
                    }
                    return;
                }
            }
        }
    }

    /// Call `mintToken` in the main window's page and wait for its answer.
    async fn mint<R: Runtime>(window: &WebviewWindow<R>, device_id: &str) -> Answer {
        let (tx, rx) = tokio::sync::oneshot::channel();
        let device_id = device_id.to_owned();
        let called = window.with_webview(move |webview| {
            ios::call_mint(
                webview.inner(),
                &device_id,
                Box::new(move |answer| {
                    let _ = tx.send(answer);
                }),
            );
        });
        if let Err(e) = called {
            return Answer::Failed(e.to_string());
        }
        match tokio::time::timeout(ANSWER_TIMEOUT, rx).await {
            Ok(Ok(answer)) => answer,
            Ok(Err(_)) => Answer::Failed("the call was dropped".into()),
            Err(_) => Answer::Failed("no answer".into()),
        }
    }

    /// This install's device id, made and stored the first time.
    fn device_id() -> Option<String> {
        match ios::read(DEVICE_ID_ACCOUNT) {
            Ok(Some(bytes)) => match String::from_utf8(bytes) {
                Ok(id) if is_device_id(&id) => return Some(id),
                _ => dlog!("share: the stored device id is malformed; making a new one"),
            },
            Ok(None) => {}
            Err(status) => {
                dlog!("share: cannot read the device id (OSStatus {status})");
                return None;
            }
        }
        let mut bytes = [0u8; 16];
        getrandom::fill(&mut bytes).ok()?;
        let id = device_id_from(bytes);
        match ios::write(
            DEVICE_ID_ACCOUNT,
            id.as_bytes(),
            Accessible::AfterFirstUnlockThisDeviceOnly,
        ) {
            Ok(()) => Some(id),
            Err(status) => {
                dlog!("share: cannot store the device id (OSStatus {status})");
                None
            }
        }
    }

    fn write(credentials: &Credentials) {
        let json = serde_json::to_vec(credentials).expect("credentials serialize");
        match ios::write(
            CREDENTIALS_ACCOUNT,
            &json,
            Accessible::AfterFirstUnlockThisDeviceOnly,
        ) {
            Ok(()) => dlog!("share: token stored for {}", credentials.server),
            Err(status) => dlog!("share: cannot store the token (OSStatus {status})"),
        }
    }

    fn delete() {
        match ios::delete(CREDENTIALS_ACCOUNT) {
            Ok(true) => dlog!("share: signed out; token removed"),
            Ok(false) => {}
            Err(status) => dlog!("share: cannot remove the token (OSStatus {status})"),
        }
    }

    fn now() -> i64 {
        SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_or(0, |d| d.as_secs() as i64)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn u(s: &str) -> Url {
        Url::parse(s).unwrap()
    }

    const SERVER: &str = "https://sheets.example.com";
    /// 2026-12-11T00:00:00Z.
    const NOW: i64 = 1_796_947_200;

    fn item(minted_at: i64, expires_at: i64) -> Credentials {
        Credentials {
            server: SERVER.into(),
            backend: "https://api.sheets.example.com".into(),
            token: "wfs_abc".into(),
            expires_at: format_rfc3339(expires_at),
            minted_at: format_rfc3339(minted_at),
            user: User {
                name: "Ada".into(),
                email: "ada@example.com".into(),
            },
        }
    }

    fn grant(token: &str, backend: &str, expires_at: &str) -> String {
        serde_json::json!({
            "token": token,
            "expiresAt": expires_at,
            "backend": backend,
            "user": { "name": "Ada", "email": "ada@example.com" },
        })
        .to_string()
    }

    #[test]
    fn a_signed_in_page_mints_and_the_sign_in_page_deletes() {
        let frontend = u("https://sheets.example.com");
        assert_eq!(
            action_for(&u("https://sheets.example.com/"), &frontend),
            Action::Mint
        );
        assert_eq!(
            action_for(&u("https://sheets.example.com/w/1/d/2?x=1"), &frontend),
            Action::Mint
        );
        assert_eq!(
            action_for(&u("https://sheets.example.com/login"), &frontend),
            Action::Delete
        );
        assert_eq!(
            action_for(
                &u("https://sheets.example.com/login?returnTo=%2Fw"),
                &frontend
            ),
            Action::Delete
        );
        assert_eq!(
            action_for(&u("https://sheets.example.com/login/callback"), &frontend),
            Action::Delete
        );
        assert_eq!(
            action_for(&u("https://sheets.example.com/loginx"), &frontend),
            Action::Mint
        );
        for elsewhere in [
            "tauri://localhost/signin.html",
            "https://other.example/w/1",
            "http://sheets.example.com/w/1",
            "https://sheets.example.com:8443/login",
        ] {
            assert_eq!(
                action_for(&u(elsewhere), &frontend),
                Action::Ignore,
                "{elsewhere}"
            );
        }
    }

    #[test]
    fn the_server_is_the_frontend_origin() {
        assert_eq!(server_of(&u("https://sheets.example.com/")), SERVER);
        assert_eq!(
            server_of(&u("http://localhost:5173/")),
            "http://localhost:5173"
        );
    }

    #[test]
    fn every_signed_in_page_mints_and_only_the_sign_in_page_deletes() {
        let frontend = u("https://sheets.example.com/");
        for signed_in in [
            "https://sheets.example.com/",
            "https://sheets.example.com/w/1",
            "https://sheets.example.com/f/abc?view=1#top",
            // Paths that merely start with the word are not the sign-in page.
            "https://sheets.example.com/login-help",
            "https://sheets.example.com/loginx/1",
        ] {
            assert_eq!(
                action_for(&u(signed_in), &frontend),
                Action::Mint,
                "{signed_in}"
            );
        }
        for sign_in in [
            "https://sheets.example.com/login",
            "https://sheets.example.com/login/",
            "https://sheets.example.com/login?error=desktop_session",
        ] {
            assert_eq!(
                action_for(&u(sign_in), &frontend),
                Action::Delete,
                "{sign_in}"
            );
        }
        for elsewhere in [
            "https://sheets.example.com:8443/w/1",
            "http://sheets.example.com/w/1",
            "https://evil.example.com/login",
        ] {
            assert_eq!(
                action_for(&u(elsewhere), &frontend),
                Action::Ignore,
                "{elsewhere}"
            );
        }
    }

    #[test]
    fn the_gate_runs_one_round_at_a_time() {
        let gate = Gate::new();
        // The first load starts the worker; it runs one round.
        assert!(gate.request());
        assert!(gate.next());
        // Loads during the round start no worker and fold into one more.
        assert!(!gate.request());
        assert!(!gate.request());
        assert!(gate.next());
        assert!(!gate.next());
        // Stopped: the next load starts a worker again.
        assert!(gate.request());
        assert!(gate.next());
        assert!(!gate.next());
    }

    #[test]
    fn the_gate_loses_no_request() {
        use std::sync::atomic::AtomicUsize;
        use std::sync::Arc;

        let gate = Arc::new(Gate::new());
        let rounds = Arc::new(AtomicUsize::new(0));
        let workers: Vec<_> = (0..8)
            .map(|_| {
                let (gate, rounds) = (gate.clone(), rounds.clone());
                std::thread::spawn(move || {
                    let mut started = Vec::new();
                    for _ in 0..1000 {
                        if gate.request() {
                            let (gate, rounds) = (gate.clone(), rounds.clone());
                            started.push(std::thread::spawn(move || {
                                while gate.next() {
                                    rounds.fetch_add(1, Ordering::SeqCst);
                                }
                            }));
                        }
                    }
                    started
                })
            })
            .collect();
        for worker in workers.into_iter().flat_map(|w| w.join().unwrap()) {
            worker.join().unwrap();
        }
        // Every request was served by some round, and the gate is idle.
        assert!(rounds.load(Ordering::SeqCst) >= 1);
        assert!(!gate.pending.load(Ordering::SeqCst));
        assert!(!gate.running.load(Ordering::SeqCst));
    }

    #[test]
    fn a_good_answer_becomes_the_item() {
        let answer = grant(
            "wfs_AbC-_09",
            "https://api.sheets.example.com",
            "2027-01-10T00:00:00.000Z",
        );
        assert_eq!(
            accept(&answer, SERVER, NOW),
            Ok(Credentials {
                server: SERVER.into(),
                backend: "https://api.sheets.example.com".into(),
                token: "wfs_AbC-_09".into(),
                expires_at: "2027-01-10T00:00:00Z".into(),
                minted_at: "2026-12-11T00:00:00Z".into(),
                user: User {
                    name: "Ada".into(),
                    email: "ada@example.com".into(),
                },
            })
        );
    }

    #[test]
    fn the_backend_must_be_on_the_servers_site() {
        let expiry = "2027-01-10T00:00:00Z";
        let check =
            |backend: &str, server: &str| accept(&grant("wfs_x", backend, expiry), server, NOW);
        for (backend, server) in [
            // The official server and its API.
            ("https://api.wafflebase.io", "https://wafflebase.io"),
            ("https://API.wafflebase.io./api", "https://wafflebase.io"),
            ("https://wafflebase.io", "https://app.wafflebase.io"),
            // Same origin, path prefix and other ports.
            ("https://sheets.example.com/api", SERVER),
            ("https://sheets.example.com:8443", SERVER),
            ("https://intranet/api", "https://intranet"),
            // Local development, any loopback literal.
            ("http://localhost:3000", "http://localhost:5173"),
            ("http://127.0.0.1:3000/api", "http://localhost:5173"),
            ("https://localhost:3000", "http://[::1]:5173"),
            // The same IP literal.
            ("https://10.0.0.5:3000", "https://10.0.0.5"),
        ] {
            assert!(check(backend, server).is_ok(), "{backend} for {server}");
        }
        for (backend, server) in [
            ("https://evil.com", "https://wafflebase.io"),
            ("https://wafflebase.io.evil.com", "https://wafflebase.io"),
            ("https://evilwafflebase.io", "https://wafflebase.io"),
            // A downgrade.
            ("http://api.wafflebase.io", "https://wafflebase.io"),
            ("http://localhost:3000", "https://wafflebase.io"),
            ("http://localhost:3000", SERVER),
            // Loopback with a remote host, either way.
            ("https://localhost:3000", "https://wafflebase.io"),
            ("https://wafflebase.io", "http://localhost:5173"),
            // Siblings: one site, but indistinguishable from tenants of a
            // multi-label public suffix without the list, so refused.
            ("https://api.example.com", SERVER),
            ("https://b.example.co.uk", "https://a.example.co.uk"),
            ("https://evil.vercel.app", "https://sheets.vercel.app"),
            // A bare suffix is never the shared part.
            ("https://io", "https://wafflebase.io"),
            ("https://wafflebase.io", "https://io"),
            // IP literals must match.
            ("https://10.0.0.6", "https://10.0.0.5"),
            ("https://10.0.0.5", "https://host.example"),
            // An unusable server.
            ("https://api.wafflebase.io", "not a url"),
        ] {
            assert_eq!(
                check(backend, server),
                Err(Refusal::Site),
                "{backend} for {server}"
            );
        }
    }

    #[test]
    fn a_bad_answer_is_refused() {
        let expiry = "2027-01-10T00:00:00Z";
        let backend = "https://api.sheets.example.com";
        for token in [
            "",
            "wfs_",
            "wfb_abc",
            "abc",
            "wfs_a b",
            "wfs_a\r\nX: y",
            "WFS_abc",
            "wfs_a+/=",
        ] {
            assert_eq!(
                accept(&grant(token, backend, expiry), SERVER, NOW),
                Err(Refusal::Token),
                "{token:?}"
            );
        }
        for backend in [
            "",
            "api.example.com",
            "javascript:alert(1)",
            "file:///etc",
            "ftp://api.example.com",
            "https://",
        ] {
            assert_eq!(
                accept(&grant("wfs_abc", backend, expiry), SERVER, NOW),
                Err(Refusal::Backend),
                "{backend:?}"
            );
        }
        for expiry in ["", "soon", "2026-12-10T23:59:59Z", "2026-12-11T00:00:00Z"] {
            assert_eq!(
                accept(&grant("wfs_abc", backend, expiry), SERVER, NOW),
                Err(Refusal::Expiry),
                "{expiry:?}"
            );
        }
        for json in [
            "null",
            "\"wfs_abc\"",
            "{}",
            r#"{"token":"wfs_abc"}"#,
            "not json",
        ] {
            assert_eq!(accept(json, SERVER, NOW), Err(Refusal::Malformed), "{json}");
        }
    }

    #[test]
    fn the_item_has_the_shape_the_extension_reads() {
        let json = serde_json::to_value(item(NOW, NOW + 30 * DAY)).unwrap();
        assert_eq!(
            json,
            serde_json::json!({
                "server": SERVER,
                "backend": "https://api.sheets.example.com",
                "token": "wfs_abc",
                "expiresAt": "2027-01-10T00:00:00Z",
                "mintedAt": "2026-12-11T00:00:00Z",
                "user": { "name": "Ada", "email": "ada@example.com" },
            })
        );
        let back: Credentials = serde_json::from_value(json).unwrap();
        assert_eq!(back, item(NOW, NOW + 30 * DAY));
    }

    /// The extension reads the item the app writes only while both name it
    /// alike and both are entitled to the access group. `project.yml` keeps
    /// its own copy of the entitlements, which XcodeGen writes over the file.
    #[test]
    fn the_extension_and_the_app_share_the_item() {
        assert_eq!(SERVICE, "io.wafflebase.share");
        assert_eq!(CREDENTIALS_ACCOUNT, "credentials");
        assert_eq!(DEVICE_ID_ACCOUNT, "device-id");
        assert_eq!(ACCESS_GROUP, "group.io.wafflebase.app");
        let swift = include_str!("../gen/apple/ShareExtension/Credentials.swift");
        for constant in [
            format!("static let appGroup = \"{ACCESS_GROUP}\""),
            format!("static let service = \"{SERVICE}\""),
            format!("static let account = \"{CREDENTIALS_ACCOUNT}\""),
        ] {
            assert!(swift.contains(&constant), "{constant}");
        }
        let group = format!("<string>{ACCESS_GROUP}</string>");
        for entitlements in [
            include_str!("../gen/apple/wafflebase-desktop_iOS/wafflebase-desktop_iOS.entitlements"),
            include_str!("../gen/apple/ShareExtension/ShareExtension.entitlements"),
        ] {
            assert!(entitlements.contains(&group), "{entitlements}");
        }
        let project = include_str!("../gen/apple/project.yml");
        assert_eq!(
            project
                .matches(&format!(
                    "com.apple.security.application-groups: [{ACCESS_GROUP}]"
                ))
                .count(),
            2,
            "both targets are entitled to the group"
        );
    }

    #[test]
    fn the_mint_script_calls_the_bridge_with_the_argument() {
        assert!(
            MINT_SCRIPT.contains("await window.__WAFFLEBASE_SHARE__?.mintToken(deviceId) ?? null")
        );
        assert!(MINT_SCRIPT.contains("JSON.stringify(grant)"));
    }

    #[test]
    fn device_ids_are_v4_uuids() {
        let id = device_id_from([0xff; 16]);
        assert_eq!(id, "ffffffff-ffff-4fff-bfff-ffffffffffff");
        assert!(is_device_id(&id));
        let id = device_id_from([0; 16]);
        assert_eq!(id, "00000000-0000-4000-8000-000000000000");
        assert!(is_device_id(&id));
        for bad in [
            "",
            "ffffffff-ffff-4fff-bfff-fffffffffff",
            "FFFFFFFF-FFFF-4FFF-BFFF-FFFFFFFFFFFF",
            "ffffffffxffff-4fff-bfff-ffffffffffff",
            "gfffffff-ffff-4fff-bfff-ffffffffffff",
        ] {
            assert!(!is_device_id(bad), "{bad}");
        }
    }

    #[test]
    fn rfc3339_times_parse_and_format() {
        assert_eq!(parse_rfc3339("1970-01-01T00:00:00Z"), Some(0));
        assert_eq!(parse_rfc3339("2026-12-11T00:00:00Z"), Some(NOW));
        assert_eq!(parse_rfc3339("2026-12-11T00:00:00.123Z"), Some(NOW));
        assert_eq!(parse_rfc3339("2026-12-11T09:00:00+09:00"), Some(NOW));
        assert_eq!(parse_rfc3339("2026-12-10T19:30:00-04:30"), Some(NOW));
        assert_eq!(parse_rfc3339("2024-02-29T12:00:00Z"), Some(1_709_208_000));
        assert_eq!(parse_rfc3339("1969-12-31T23:59:59Z"), Some(-1));
        for bad in [
            "",
            "2026-12-11",
            "2026-12-11 00:00:00Z",
            "2026-12-11T00:00:00",
            "2026-13-01T00:00:00Z",
            "2026-02-29T00:00:00Z",
            "2026-12-11T24:00:00Z",
            "2026-12-11T00:00:00.Z",
            "2026-12-11T00:00:00+0900",
            "2026-12-11T00:00:00+9:00",
            "+026-12-11T00:00:00Z",
            "2026-12-11T00:00:00Zjunk",
        ] {
            assert_eq!(parse_rfc3339(bad), None, "{bad}");
        }
        assert_eq!(format_rfc3339(0), "1970-01-01T00:00:00Z");
        assert_eq!(format_rfc3339(NOW + 3661), "2026-12-11T01:01:01Z");
        assert_eq!(format_rfc3339(-1), "1969-12-31T23:59:59Z");
        for secs in [0, NOW, 1_709_208_000, 4_102_444_799, -86_400 * 365] {
            assert_eq!(parse_rfc3339(&format_rfc3339(secs)), Some(secs));
        }
    }
}
