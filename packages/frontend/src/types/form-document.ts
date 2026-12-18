import {
  createFormDefinition,
  type FormDefinition,
  type FormItem,
} from '@wafflebase/core/forms';

/**
 * Yorkie document root for a form (`form-<id>`). The root IS the form
 * definition the backend snapshots on publish (`@wafflebase/core/forms`), so
 * a field added here is a contract change, not a frontend detail.
 *
 * Yorkie JSON cannot hold `undefined`: optional fields are omitted (or
 * deleted), never set to `undefined`.
 */
export type YorkieFormRoot = FormDefinition;

/**
 * Presence for the form builder. `username`/`email`/`photo` feed the shared
 * `UserPresence` avatars; `selectedItemId` puts a peer's dot on the outline
 * row they are editing.
 */
export type FormPresence = {
  username: string;
  email: string;
  photo: string;
  color: string;
  selectedItemId: string | null;
};

/** The browser's IANA time zone, or `undefined` when the runtime has none. */
export function browserTimeZone(): string | undefined {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || undefined;
  } catch {
    return undefined;
  }
}

/**
 * Initial root for a new form: one untitled short-answer question, the Maple
 * theme, members-only audience, and the creator's time zone for the response
 * sheet's Timestamp (absent would mean UTC). `client.attach({ initialRoot })`
 * writes only the keys the document does not have yet.
 */
export function initialFormRoot(): YorkieFormRoot {
  const root = createFormDefinition();
  const timeZone = browserTimeZone();
  if (timeZone) root.settings.timeZone = timeZone;
  return root;
}

/**
 * The root a share-link visitor attaches with. A viewer must not seed keys
 * into a never-edited document from their own client (see
 * `notesInitialRootForRole`); every reader of the root goes through
 * {@link normalizeFormRoot}, so a missing key reads as its default.
 */
export function formInitialRootForRole(
  role: string,
): Partial<YorkieFormRoot> {
  return role === 'viewer' ? {} : initialFormRoot();
}

/**
 * A plain, complete definition from whatever the root holds: missing keys
 * take their defaults. Reads never write back.
 */
export function normalizeFormRoot(
  raw: Partial<YorkieFormRoot> | null | undefined,
): FormDefinition {
  const base = createFormDefinition();
  const value = raw ?? {};
  return {
    title: typeof value.title === 'string' ? value.title : '',
    description:
      typeof value.description === 'string' ? value.description : '',
    items: Array.isArray(value.items) ? (value.items as FormItem[]) : [],
    theme: value.theme ? { ...base.theme, ...value.theme } : base.theme,
    settings: value.settings
      ? { ...base.settings, ...value.settings }
      : base.settings,
  };
}

/**
 * The settings `PUT …/live-settings` changes on the live publication without
 * a publish. `timeZone: null` clears the zone (UTC).
 */
export type FormLiveSettings = {
  accepting?: boolean;
  closedMessage?: string;
  notify?: boolean;
  timeZone?: string | null;
};

/**
 * `definition` with a live-settings change applied, as the backend applies it
 * to the publication. The builder patches its cached copy of the published
 * definition with this, so the draft-vs-published comparison agrees with the
 * server without refetching.
 */
export function withLiveSettings(
  definition: FormDefinition,
  patch: FormLiveSettings,
): FormDefinition {
  const settings = { ...definition.settings };
  if (patch.accepting !== undefined) settings.accepting = patch.accepting;
  if (patch.closedMessage !== undefined) settings.closedMessage = patch.closedMessage;
  if (patch.notify !== undefined) settings.notify = patch.notify;
  if (patch.timeZone === null) delete settings.timeZone;
  else if (patch.timeZone !== undefined) settings.timeZone = patch.timeZone;
  return { ...definition, settings };
}

/**
 * Deterministic avatar/dot color for a collaborator, from a stable seed (the
 * username), matching `noteUserColor`.
 */
export function formUserColor(seed: string): string {
  let hash = 0;
  for (let i = 0; i < seed.length; i++) {
    hash = (hash * 31 + seed.charCodeAt(i)) | 0;
  }
  return `hsl(${Math.abs(hash) % 360}, 70%, 45%)`;
}
