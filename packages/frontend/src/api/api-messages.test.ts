// @vitest-environment dom-free
import { afterEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_LOCALE, setLocale } from "@wafflebase/core/i18n";

vi.mock("./auth", () => ({ fetchWithAuth: vi.fn() }));

import { fetchWithAuth } from "./auth";
import { deleteAccount } from "./account";
import { addReaction } from "./chat-reactions";
import { userFacingError } from "./http-error";

const mockFetch = vi.mocked(fetchWithAuth);

/** A refusal with no body, so `assertOk` falls back to its own message. */
function empty(status: number) {
  return new Response(null, { status });
}

async function failure(run: () => Promise<unknown>): Promise<unknown> {
  try {
    await run();
  } catch (error) {
    return error;
  }
  throw new Error("expected the request to fail");
}

describe("api failure messages", () => {
  afterEach(() => {
    setLocale(DEFAULT_LOCALE);
    mockFetch.mockReset();
  });

  it("falls back to an English sentence by default", async () => {
    mockFetch.mockResolvedValue(empty(400));
    const error = await failure(() => deleteAccount("a@b.c"));
    expect(userFacingError(error, "fallback")).toBe(
      "Couldn't delete your account",
    );
  });

  it("falls back to the Korean sentence in a Korean UI", async () => {
    setLocale("ko");
    mockFetch.mockResolvedValue(empty(400));
    const error = await failure(() => deleteAccount("a@b.c"));
    expect(userFacingError(error, "fallback")).toBe(
      "계정을 삭제하지 못했습니다",
    );
  });

  it("reads status overrides in the locale active when the request fails", async () => {
    setLocale("ko");
    mockFetch.mockResolvedValue(empty(429));
    const error = await failure(() => addReaction("ws", "m1", "👍"));
    expect(userFacingError(error, "fallback")).toBe(
      "반응을 너무 빠르게 남기고 있습니다. 잠시 후 다시 시도하세요.",
    );
  });
});
