import { setLocale } from "@wafflebase/core/i18n";
import { preferredLocale } from "./locale-preference";

/**
 * Picks the UI locale before anything renders. `main.tsx` imports this
 * module first, so it runs before the rest of the app's module graph is
 * evaluated — a module that (wrongly) reads messages at its top level still
 * sees the right language. Message getters are meant to be called at render
 * time regardless.
 */
const locale = preferredLocale();
setLocale(locale);
document.documentElement.lang = locale;
