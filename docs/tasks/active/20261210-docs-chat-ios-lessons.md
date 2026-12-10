# Docs: chat and the iPhone/iPad app — lessons

- A UI PR that changes chrome every page shows (#1239's sidebar, #1255's
  phone header) silently stales screenshots on pages that never mention the
  feature; the per-PR "update its screenshots" rule only catches pages the
  PR touches. Grep the image batch's commit date, not the page subject.
- Self-review round 1 (panel, 6 lenses): no blocking findings. Fixed four
  non-blocking: desktop-app.md still said "No iOS app ships yet"; the
  docs README page index lacked start/ios; Android led with the iPhone
  guide (now neither guide is accented there, with a test); the
  WAFFLEBASE_MOBILE_SIGNIN config row now names the impersonation risk.
  Deferred: support.html's /docs link is outside the homepage link checker.
- UI check: Apps section rendered at 393 (iPhone UA, WebKit) and 1440
  (Chromium): the visitor's own guide leads in syrup, the other is quiet.
