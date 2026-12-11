// @vitest-environment dom-free
import { describe, expect, it } from "vitest";

import type { BotDto } from "@/api/bots";
import {
  botReach,
  botStatus,
  CONNECT_POLL_MS,
  connectPollMs,
  dmBotIds,
  unansweredBotNotices,
} from "../bot-status";

const NOW = new Date("2026-11-29T12:00:00.000Z").getTime();
const ME = 1;
const recent = new Date(NOW - 10_000).toISOString();
const stale = new Date(NOW - 10 * 60_000).toISOString();

function bot(over: Partial<BotDto> = {}): BotDto {
  return {
    id: 9,
    username: "deck-bot",
    photo: null,
    invokers: "owner",
    owner: { id: ME, username: "alex" },
    createdAt: "2026-11-01T00:00:00.000Z",
    lastSeenAt: recent,
    hosts: [{ apiKeyId: "k1", name: "MacBook", lastUsedAt: recent }],
    ...over,
  };
}

describe("botStatus", () => {
  it("is not connected once every host is gone, whatever polled last", () => {
    expect(botStatus(bot({ hosts: [] }), NOW).state).toBe("none");
    expect(botStatus(bot(), NOW).state).toBe("listening");
    expect(
      botStatus(
        bot({ hosts: [{ apiKeyId: "k1", name: "m", lastUsedAt: stale }] }),
        NOW,
      ).state,
    ).toBe("offline");
  });

  // Review round 3: disconnecting the listening host must not leave the
  // bot Listening on the strength of the bot-level lastSeenAt.
  it("reads the live hosts, not the bot's last poll", () => {
    const remaining = [{ apiKeyId: "k2", name: "old", lastUsedAt: stale }];
    expect(
      botStatus(bot({ lastSeenAt: recent, hosts: remaining }), NOW).state,
    ).toBe("offline");
    expect(
      botStatus(
        bot({ hosts: [{ apiKeyId: "k2", name: "new", lastUsedAt: null }] }),
        NOW,
      ),
    ).toEqual({ state: "none", text: "Paired, not listening yet" });
  });
});

describe("botReach", () => {
  it("says nothing for a listening bot its owner asks", () => {
    expect(botReach(bot(), ME, NOW)).toEqual({
      label: "Listening",
      tone: "success",
      notice: null,
    });
  });

  it("tells anyone else only the owner can give it work", () => {
    const reach = botReach(bot(), 2, NOW);
    expect(reach.label).toBe("Owner only");
    expect(reach.notice).toBe(
      "Only alex can give deck-bot work, so it won't answer you.",
    );
    expect(botReach(bot({ owner: null }), 2, NOW).notice).toMatch(
      /has no owner/,
    );
  });

  it("lets anyone ask a members bot", () => {
    expect(botReach(bot({ invokers: "members" }), 2, NOW).notice).toBeNull();
  });

  it("says a message waits for an offline or unconnected bot", () => {
    const staleHost = [{ apiKeyId: "k1", name: "m", lastUsedAt: stale }];
    expect(
      botReach(bot({ lastSeenAt: stale, hosts: staleHost }), ME, NOW),
    ).toMatchObject({
      label: "Offline",
      notice: expect.stringMatching(/pick this up when its host listens/),
    });
    expect(botReach(bot({ hosts: [] }), ME, NOW)).toMatchObject({
      label: "Not connected",
      notice: expect.stringMatching(/Settings → Bots/),
    });
  });
});

describe("unansweredBotNotices", () => {
  const offline = {
    userId: "9",
    kind: "bot" as const,
    reach: botReach(
      bot({ hosts: [{ apiKeyId: "k1", name: "m", lastUsedAt: stale }] }),
      ME,
      NOW,
    ),
  };
  const listening = {
    userId: "8",
    kind: "bot" as const,
    reach: botReach(bot({ id: 8 }), ME, NOW),
  };
  const person = { userId: "2", kind: "person" as const };

  it("speaks for each reached bot that will not answer", () => {
    const members = [offline, listening, person];
    expect(unansweredBotNotices(members, [], [])).toEqual([]);
    expect(unansweredBotNotices(members, [], ["8", "2"])).toEqual([]);
    expect(unansweredBotNotices(members, [], ["9"])).toEqual([
      offline.reach.notice,
    ]);
    // A DM's bot is reached without a mention.
    expect(unansweredBotNotices(members, ["9"], [])).toEqual([
      offline.reach.notice,
    ]);
  });
});

describe("dmBotIds", () => {
  it("names the bots of a DM, and none elsewhere", () => {
    const members = [
      { id: 1, username: "alex", photo: null },
      { id: 9, username: "deck-bot", photo: null, kind: "bot" as const },
    ];
    expect(dmBotIds({ kind: "dm", members } as never)).toEqual(["9"]);
    expect(dmBotIds({ kind: "public", members } as never)).toEqual([]);
    expect(dmBotIds(undefined)).toEqual([]);
  });
});

// Review round 1: the dialog's pairing progress comes from this polling,
// which the component test only stands in for by invalidating.
describe("connectPollMs", () => {
  const known = new Set(["k1"]);
  const host = (lastUsedAt: string | null) => ({
    hosts: [
      { apiKeyId: "k1", name: "old", lastUsedAt: recent },
      { apiKeyId: "k2", name: "MacBook", lastUsedAt },
    ],
  });

  it("polls only while a code is out", () => {
    expect(connectPollMs(bot(), false, known, NOW)).toBe(false);
    expect(connectPollMs(bot(), true, known, NOW)).toBe(CONNECT_POLL_MS);
  });

  it("keeps polling through the paired step, and stops once the new host listens", () => {
    expect(connectPollMs(host(null), true, known, NOW)).toBe(CONNECT_POLL_MS);
    expect(connectPollMs(host(stale), true, known, NOW)).toBe(CONNECT_POLL_MS);
    expect(connectPollMs(host(recent), true, known, NOW)).toBe(false);
  });

  it("stops for any new host that listens, not only the first", () => {
    const two = {
      hosts: [
        { apiKeyId: "k2", name: "idle", lastUsedAt: null },
        { apiKeyId: "k3", name: "live", lastUsedAt: recent },
      ],
    };
    expect(connectPollMs(two, true, known, NOW)).toBe(false);
  });

  it("is not stopped by an older host that listens", () => {
    // k1 listens, but it is not the host this code pairs.
    expect(connectPollMs(bot(), true, known, NOW)).toBe(CONNECT_POLL_MS);
  });
});
