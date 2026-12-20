# Android app on Google Play — lessons

- Check platform gates for "not iOS ⇒ desktop" assumptions (`PLATFORM`,
  `isDesktopAppShell`, `BUNDLED_ORIGIN`) before adding a new mobile target;
  they silently misclassify Android.
- Android soft keyboards report `keyCode 229` for almost every key; any
  "return early on 229" guard is a candidate bug on Android.
- Start long-lead store items (developer account verification, closed
  testing) on day 0; they bound the calendar more than the code does.
