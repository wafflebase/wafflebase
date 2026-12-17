import { WEBHOOK_EVENT_TYPES, type WebhookEventType } from "@/api/webhooks";
import { webhooksMessages } from "./messages";

/**
 * The event picker's vocabulary: use-case presets over the grouped full list
 * (docs/design/webhooks.md § User experience). A preset only pre-checks a
 * bundle; the checkboxes underneath stay the source of truth.
 *
 * The tables hold ids only; labels come from `webhooksMessages` at render
 * time, so they follow the UI language.
 */

export type WebhookPresetId = "channel" | "backup" | "members" | "everything";

export interface WebhookPreset {
  id: WebhookPresetId;
  events: readonly WebhookEventType[];
}

export const WEBHOOK_PRESETS: readonly WebhookPreset[] = [
  {
    id: "channel",
    events: ["document.created", "document.moved", "document.trashed"],
  },
  {
    id: "backup",
    events: [
      "document.content_updated",
      "document.renamed",
      "document.trashed",
      "document.restored",
      "document.deleted",
    ],
  },
  {
    id: "members",
    events: ["member.joined", "member.removed"],
  },
  {
    id: "everything",
    events: WEBHOOK_EVENT_TYPES,
  },
];

export const DEFAULT_PRESET: WebhookPresetId = "everything";

export type WebhookEventGroupId = "documents" | "folders" | "members";

export const WEBHOOK_EVENT_GROUPS: ReadonlyArray<{
  id: WebhookEventGroupId;
  events: readonly WebhookEventType[];
}> = [
  {
    id: "documents",
    events: [
      "document.created",
      "document.renamed",
      "document.moved",
      "document.content_updated",
      "document.trashed",
      "document.restored",
      "document.deleted",
    ],
  },
  {
    id: "folders",
    events: ["folder.created", "folder.updated", "folder.deleted"],
  },
  {
    id: "members",
    events: ["member.joined", "member.removed"],
  },
];

/**
 * The hint under an event's label; only events with a surprise carry one.
 * `content_updated` carries its latency: it is coalesced, so without this it
 * reads as broken the first time someone types and waits.
 */
export function eventHint(type: WebhookEventType): string | undefined {
  return type === "document.content_updated"
    ? webhooksMessages().contentUpdatedHint
    : undefined;
}

/** The preset whose bundle is exactly `selected`, or null for a custom mix. */
export function presetFor(
  selected: ReadonlySet<string>,
): WebhookPresetId | null {
  for (const preset of WEBHOOK_PRESETS) {
    if (
      preset.events.length === selected.size &&
      preset.events.every((e) => selected.has(e))
    ) {
      return preset.id;
    }
  }
  return null;
}

/**
 * The stored `events` filter → the checked set. Empty means every event,
 * so it checks them all.
 */
export function selectionFromEvents(events: readonly string[]): Set<string> {
  return new Set(events.length === 0 ? WEBHOOK_EVENT_TYPES : events);
}

/**
 * The checked set → the stored `events` filter. Every box checked is sent as
 * the empty list, so an "Everything" webhook also receives event types added
 * after it was created — the audit case wants exactly that.
 */
export function eventsFromSelection(selected: ReadonlySet<string>): string[] {
  if (WEBHOOK_EVENT_TYPES.every((e) => selected.has(e))) return [];
  return WEBHOOK_EVENT_TYPES.filter((e) => selected.has(e));
}

/** A short, human label for a stored `events` filter, for list rows. */
export function describeEvents(events: readonly string[]): string {
  const t = webhooksMessages();
  if (events.length === 0) return t.allEvents;
  const preset = presetFor(new Set(events));
  if (preset) return t.presets[preset].label;
  return t.eventCount(events.length);
}
