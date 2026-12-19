// @vitest-environment dom-free
import { afterEach, describe, expect, it, vi } from "vitest";
import { refreshAuthSession } from "./auth";
import {
  fetchPublicForm,
  fetchPublicFormSlots,
  PublicFormError,
  submitPublicForm,
} from "./public-forms";

vi.mock("./auth", () => ({ refreshAuthSession: vi.fn() }));

function respond(status: number, body: unknown = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

async function codeOf(promise: Promise<unknown>) {
  const error = await promise.catch((e: unknown) => e);
  expect(error).toBeInstanceOf(PublicFormError);
  return error as PublicFormError;
}

describe("public forms api", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it("sends credentials and refreshes once before reporting sign-in required", async () => {
    const fetchMock = vi.fn().mockImplementation(async () => respond(401, { code: "sign-in-required" }));
    vi.stubGlobal("fetch", fetchMock);
    vi.mocked(refreshAuthSession).mockResolvedValue(true);

    const error = await codeOf(fetchPublicForm("pub 1"));
    expect(error.code).toBe("sign-in-required");
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[0][0]).toMatch(/\/api\/v1\/public\/forms\/pub%201$/);
    expect(fetchMock.mock.calls[0][1]).toMatchObject({ credentials: "include" });
  });

  it("always sends the version the respondent saw", async () => {
    const fetchMock = vi.fn().mockResolvedValue(respond(202, { accepted: true, seq: 1 }));
    vi.stubGlobal("fetch", fetchMock);
    await submitPublicForm("x", { answers: { q: "a" }, version: 3, website: "" });
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({
      answers: { q: "a" },
      version: 3,
      website: "",
    });
  });

  it("maps 404 to not-found", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(respond(404)));
    expect((await codeOf(fetchPublicForm("x"))).code).toBe("not-found");
  });

  it("maps a 5xx to unavailable, other refusals to failed, and lets a network error through", async () => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValueOnce(respond(503))
        .mockResolvedValueOnce(respond(500))
        .mockResolvedValueOnce(respond(429))
        .mockRejectedValueOnce(new TypeError("Failed to fetch")),
    );
    expect((await codeOf(fetchPublicForm("x"))).code).toBe("unavailable");
    expect((await codeOf(submitPublicForm("x", { answers: {}, version: 1 }))).code).toBe("unavailable");
    expect((await codeOf(fetchPublicForm("x"))).code).toBe("failed");
    await expect(fetchPublicForm("x")).rejects.toBeInstanceOf(TypeError);
  });

  it("maps 422 to per-question errors and 409 to closed or already-responded", async () => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValueOnce(respond(422, { errors: { q1: "required" } }))
        .mockResolvedValueOnce(respond(409, { code: "already-responded" }))
        .mockResolvedValueOnce(respond(409, { message: "Form is closed" }))
        .mockResolvedValueOnce(respond(409, { code: "form-updated", version: 4 })),
    );
    const invalid = await codeOf(submitPublicForm("x", { answers: {}, version: 1 }));
    expect(invalid.code).toBe("invalid");
    expect(invalid.errors).toEqual({ q1: "required" });
    expect((await codeOf(submitPublicForm("x", { answers: {}, version: 1 }))).code).toBe("already-responded");
    expect((await codeOf(submitPublicForm("x", { answers: {}, version: 1 }))).code).toBe("closed");
    const updated = await codeOf(submitPublicForm("x", { answers: {}, version: 1 }));
    expect(updated.code).toBe("form-updated");
    expect(updated.version).toBe(4);
  });

  it("maps a 409 slot-full to its question", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(respond(409, { code: "slot-full", questionId: "q-when" })),
    );
    const full = await codeOf(submitPublicForm("x", { answers: {}, version: 1 }));
    expect(full.code).toBe("slot-full");
    expect(full.questionId).toBe("q-when");
  });

  it("reads slot counts for a date span with credentials", async () => {
    const counts = { "q-when": { "2026-12-21 10:00": { booked: 2, waiting: 0 } } };
    const fetchMock = vi.fn().mockResolvedValue(respond(200, counts));
    vi.stubGlobal("fetch", fetchMock);
    expect(await fetchPublicFormSlots("pub1", "2026-12-01", "2026-12-31")).toEqual(counts);
    expect(fetchMock.mock.calls[0][0]).toMatch(
      /\/api\/v1\/public\/forms\/pub1\/slots\?from=2026-12-01&to=2026-12-31$/,
    );
    expect(fetchMock.mock.calls[0][1]).toMatchObject({ method: "GET", credentials: "include" });
  });
});
