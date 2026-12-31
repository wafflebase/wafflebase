import type { AuditActor, AuditEvent, AuditFilter } from "@/api/audit-log";
import { intlLocale } from "@/lib/i18n/format";
import { auditMessages } from "./messages";

/**
 * What a workspace's log can hold, for the filter. `workspace.deleted` is
 * left out: a deleted workspace has no log to look in, so that event is the
 * server admin's.
 */
export const AUDIT_FILTER_GROUPS: Array<{ group: string; actions: string[] }> =
  [
    { group: "share_link", actions: ["created", "revoked"] },
    { group: "pdf_link", actions: ["created"] },
    { group: "api_key", actions: ["created", "revoked"] },
    { group: "invite", actions: ["created", "revoked", "accepted"] },
    {
      group: "member",
      actions: ["joined", "removed", "left", "role_changed"],
    },
    {
      group: "document",
      actions: ["trashed", "restored", "deleted", "moved"],
    },
    { group: "folder", actions: ["deleted", "moved"] },
    { group: "workspace", actions: ["renamed", "settings_changed"] },
    { group: "webhook", actions: ["created", "changed", "deleted"] },
  ].map(({ group, actions }) => ({
    group,
    actions: actions.map((verb) => `${group}.${verb}`),
  }));

/** The event in words, or its own name when this build has none for it. */
export function actionLabel(action: string): string {
  return auditMessages().actions[action] ?? action;
}

export function actorLabel(actor: { name: string | null } | null): string {
  const t = auditMessages();
  return actor ? (actor.name ?? t.deletedAccount) : t.nobody;
}

/** A person in the filter, told apart from others with the same label. */
export function actorOption(actor: AuditActor, all: AuditActor[]): string {
  const label = actorLabel(actor);
  if (all.filter((a) => actorLabel(a) === label).length < 2) return label;
  return `${label} (${actor.email ?? `#${actor.id}`})`;
}

/** "with API key CI (wfb_abcd…)"; null for an ordinary signed-in session. */
export function viaLabel(via: AuditEvent["via"]): string | null {
  const t = auditMessages().via;
  if (via?.type === "api_key") return t.apiKey(via.name);
  if (via?.type === "oauth") return t.oauth(via.name);
  return null;
}

/**
 * The filter for what the date fields say. Days are the reader's own: `from`
 * starts at their midnight and `to` runs to the end of its day, so the same
 * day in both is that whole day.
 */
export function dayRange(
  from: string,
  to: string,
): Pick<AuditFilter, "from" | "to"> {
  const start = parseDay(from);
  const end = parseDay(to);
  // By calendar day, not by 24 hours: a clock change makes a day 23 or 25.
  end?.setDate(end.getDate() + 1);
  return { from: start?.toISOString(), to: end?.toISOString() };
}

function parseDay(value: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return null;
  return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
}

type Metadata = Record<string, unknown>;

const isRecord = (value: unknown): value is Metadata =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** A stored scalar in words: switches read On and Off. */
function scalar(value: unknown): string {
  const t = auditMessages();
  if (typeof value === "boolean") return value ? t.details.on : t.details.off;
  if (value === "active") return t.details.on;
  if (value === "disabled") return t.details.off;
  return String(value ?? "—");
}

/**
 * The facts under an event, each a short phrase. Everything read here came as
 * JSON the server stored, perhaps long ago or by a newer version, so each
 * field is checked and an odd one is left out.
 */
export function eventDetails(event: AuditEvent): string[] {
  const t = auditMessages();
  const d = t.details;
  const m = event.metadata ?? {};
  if (!(event.action in t.actions)) return unknownDetails(m);

  const lines: string[] = [];
  const text = (value: unknown): value is string =>
    typeof value === "string" && value !== "";
  const role = (value: string) => t.roles[value] ?? value;

  if (event.action === "member.role_changed") {
    if (text(m.from) && text(m.to)) {
      lines.push(d.change(role(m.from), role(m.to)));
    }
  } else if (event.action === "workspace.renamed") {
    if (text(m.from) && text(m.to)) lines.push(d.change(m.from, m.to));
  } else if (text(m.role)) {
    lines.push(role(m.role));
  }
  if (text(m.email)) lines.push(m.email);
  if (text(m.prefix)) lines.push(`${m.prefix}…`);
  if (event.ownerName) lines.push(d.ownedBy(event.ownerName));
  if (text(m.host)) lines.push(m.host);
  if (event.action.endsWith(".created") && "expiresAt" in m) {
    lines.push(
      text(m.expiresAt)
        ? d.expires(new Date(m.expiresAt).toLocaleDateString(intlLocale()))
        : d.noExpiry,
    );
  }
  if (event.action === "document.moved") lines.push(...moveDetails(m));
  if (typeof m.toWorkspaceId === "string") lines.push(d.toWorkspace);
  if (typeof m.fromWorkspaceId === "string") lines.push(d.fromWorkspace);
  if (typeof m.documents === "number") lines.push(d.documents(m.documents));
  if (typeof m.subfolders === "number" && m.subfolders > 0) {
    lines.push(d.subfolders(m.subfolders));
  }
  if (isRecord(m.changes)) lines.push(...changeDetails(m.changes));
  if (m.secretRotated === true) lines.push(d.secretRotated);
  if (text(m.reason) && t.reasons[m.reason]) lines.push(t.reasons[m.reason]);
  return lines;
}

/** Each side of a move across workspaces knows only its own folder. */
function moveDetails(m: Metadata): string[] {
  const d = auditMessages().details;
  const folder = (value: unknown) =>
    isRecord(value)
      ? typeof value.name === "string"
        ? value.name
        : d.unnamedFolder
      : d.topLevel;
  if ("fromFolder" in m && "toFolder" in m) {
    return [d.change(folder(m.fromFolder), folder(m.toFolder))];
  }
  if ("fromFolder" in m) return [folder(m.fromFolder)];
  if ("toFolder" in m) return [folder(m.toFolder)];
  return [];
}

function changeDetails(changes: Metadata): string[] {
  const t = auditMessages();
  const lines = Object.entries(changes).flatMap(([field, change]) => {
    if (field === "events") return [t.details.eventsChanged];
    // Lists of ids: that they changed is all there is to say in a line.
    if (field === "documentTypes" || field === "folderIds") {
      return [t.details.filtersChanged];
    }
    if (!isRecord(change)) return [];
    return [
      t.details.fieldChange(
        t.fields[field] ?? field,
        scalar(change.from),
        scalar(change.to),
      ),
    ];
  });
  return [...new Set(lines)];
}

/** An event this build has no words for: its plain values, as stored. */
function unknownDetails(m: Metadata): string[] {
  return Object.entries(m)
    .filter(([, value]) =>
      ["string", "number", "boolean"].includes(typeof value),
    )
    .map(([key, value]) => `${key}: ${String(value)}`);
}
