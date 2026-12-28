// @vitest-environment dom-free
import { afterEach, describe, expect, it } from "vitest";
import { DEFAULT_LOCALE, setLocale } from "@wafflebase/core/i18n";

import type { AuditEvent } from "@/api/audit-log";
import {
  AUDIT_FILTER_GROUPS,
  actionLabel,
  actorLabel,
  actorOption,
  dayRange,
  eventDetails,
  viaLabel,
} from "../audit-copy";

function event(action: string, over: Partial<AuditEvent> = {}): AuditEvent {
  return {
    id: "e1",
    createdAt: "2026-12-28T00:00:00.000Z",
    action,
    actor: null,
    via: null,
    target: { type: "document", id: "d1", name: "Plan" },
    ownerName: null,
    metadata: null,
    ...over,
  };
}

const details = (action: string, metadata: Record<string, unknown>) =>
  eventDetails(event(action, { metadata }));

afterEach(() => setLocale(DEFAULT_LOCALE));

describe("audit copy", () => {
  it("tells apart people the filter would name alike", () => {
    const all = [
      { id: 1, name: "Kim", email: "a@x.com" },
      { id: 2, name: "Kim", email: "b@x.com" },
      { id: 3, name: "Lee", email: "c@x.com" },
      { id: 8, name: null, email: null },
      { id: 9, name: null, email: null },
    ];
    expect(all.map((a) => actorOption(a, all))).toEqual([
      "Kim (a@x.com)",
      "Kim (b@x.com)",
      "Lee",
      "Deleted account (#8)",
      "Deleted account (#9)",
    ]);
  });

  it("has words in both languages for everything the filter offers", () => {
    for (const locale of ["en", "ko"] as const) {
      setLocale(locale);
      for (const { actions } of AUDIT_FILTER_GROUPS) {
        for (const action of actions) {
          expect(actionLabel(action)).not.toBe(action);
        }
      }
    }
  });

  it("shows an action it does not know by its own name and plain values", () => {
    expect(actionLabel("vault.opened")).toBe("vault.opened");
    expect(
      details("vault.opened", { door: "north", count: 2, nested: { a: 1 } }),
    ).toEqual(["door: north", "count: 2"]);
  });

  it("names a person, a deleted one, and nobody", () => {
    expect(actorLabel({ name: "ada" })).toBe("ada");
    expect(actorLabel({ name: null })).toBe("Deleted account");
    expect(actorLabel(null)).toBe("Wafflebase");
  });

  it("mentions a credential only when it is not the browser session", () => {
    expect(viaLabel({ type: "session", name: null })).toBeNull();
    expect(viaLabel({ type: "api_key", name: "CI (wfb_ab…)" })).toBe(
      "with API key CI (wfb_ab…)",
    );
    expect(viaLabel({ type: "oauth", name: null })).toBe(
      "with a connected app",
    );
    expect(viaLabel({ type: "carrier_pigeon", name: "x" })).toBeNull();
  });

  it("describes each kind of change", () => {
    expect(
      details("share_link.created", { role: "editor", expiresAt: null }),
    ).toEqual(["Can edit", "Never expires"]);
    // Why it went is the news, not when it would have gone anyway.
    expect(
      details("share_link.revoked", {
        role: "viewer",
        expiresAt: null,
        reason: "template_takedown",
      }),
    ).toEqual(["Can view", "Template taken down"]);
    expect(
      details("member.role_changed", { from: "member", to: "owner" }),
    ).toEqual(["Member → Owner"]);
    expect(
      details("document.moved", {
        fromFolder: { id: "f1", name: "Legal" },
        toFolder: null,
      }),
    ).toEqual(["Legal → Top level"]);
    expect(
      details("document.moved", { fromFolder: null, toWorkspaceId: "w2" }),
    ).toEqual(["Top level", "To another workspace"]);
    expect(
      details("folder.deleted", { documents: 1, subfolders: 0 }),
    ).toEqual(["1 document"]);
    expect(
      details("workspace.settings_changed", {
        changes: { chatEnabled: { from: true, to: false } },
      }),
    ).toEqual(["Chat: On → Off"]);
    expect(
      details("webhook.changed", {
        host: "hooks.example.com",
        changes: {
          status: { from: "active", to: "disabled" },
          documentTypes: { from: [], to: ["doc"] },
          folderIds: { from: [], to: ["f1"] },
        },
        reason: "failing",
      }),
    ).toEqual([
      "hooks.example.com",
      "Status: On → Off",
      "Document filter changed",
      "Deliveries kept failing",
    ]);
  });

  it("leaves out fields that are not what they should be", () => {
    expect(
      details("member.role_changed", { from: 1, to: null, role: [] }),
    ).toEqual([]);
    expect(
      details("webhook.changed", { changes: { name: "x" }, host: 5 }),
    ).toEqual([]);
  });

  it("covers whole days of the reader's own calendar", () => {
    expect(dayRange("2026-12-28", "2026-12-28")).toEqual({
      from: new Date(2026, 11, 28).toISOString(),
      to: new Date(2026, 11, 29).toISOString(),
    });
    expect(dayRange("", "2026-12-31").to).toBe(
      new Date(2027, 0, 1).toISOString(),
    );
    expect(dayRange("", "")).toEqual({ from: undefined, to: undefined });
  });
});
