// @vitest-environment dom-free
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./auth", () => ({ fetchWithAuth: vi.fn() }));

import { fetchWithAuth } from "./auth";
import {
  customEmojiSrc,
  deleteCustomEmoji,
  fetchCustomEmoji,
  uploadCustomEmoji,
} from "./chat-emoji";

const mockFetch = vi.mocked(fetchWithAuth);

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

const SHIPIT = {
  id: "11111111-1111-4111-8111-111111111111",
  name: "shipit",
  url: "/workspaces/ws-1/chat/emoji/11111111-1111-4111-8111-111111111111/image",
  createdBy: { id: 1, username: "me" },
  createdAt: "2026-12-01T00:00:00.000Z",
};

describe("chat emoji api", () => {
  beforeEach(() => {
    mockFetch.mockReset();
    vi.stubEnv("VITE_BACKEND_API_URL", "http://api.test");
  });
  afterEach(() => vi.unstubAllEnvs());

  describe("customEmojiSrc", () => {
    it("puts a backend-relative url on the backend origin", () => {
      expect(customEmojiSrc(SHIPIT.url)).toBe(`http://api.test${SHIPIT.url}`);
      expect(customEmojiSrc("workspaces/x/image")).toBe(
        "http://api.test/workspaces/x/image",
      );
    });

    it("joins a base with a trailing slash without doubling it", () => {
      vi.stubEnv("VITE_BACKEND_API_URL", "http://api.test/");
      expect(customEmojiSrc(SHIPIT.url)).toBe(`http://api.test${SHIPIT.url}`);
    });

    it("leaves an absolute url alone", () => {
      expect(customEmojiSrc("https://cdn.test/e.png")).toBe(
        "https://cdn.test/e.png",
      );
    });

    it("stays relative without a backend base", () => {
      vi.stubEnv("VITE_BACKEND_API_URL", "");
      expect(customEmojiSrc(SHIPIT.url)).toBe(SHIPIT.url);
    });
  });

  describe("fetchCustomEmoji", () => {
    it("lists a workspace's emoji", async () => {
      mockFetch.mockResolvedValue(json({ emoji: [SHIPIT] }));
      await expect(fetchCustomEmoji("ws-1")).resolves.toEqual([SHIPIT]);
      expect(String(mockFetch.mock.calls[0][0])).toBe(
        "http://api.test/workspaces/ws-1/chat/emoji",
      );
    });

    it("reads a backend without the route (404) as no emoji", async () => {
      mockFetch.mockResolvedValue(new Response(null, { status: 404 }));
      await expect(fetchCustomEmoji("ws-1")).resolves.toEqual([]);
    });

    it("throws on any other failure", async () => {
      mockFetch.mockResolvedValue(json({ message: "boom" }, 500));
      await expect(fetchCustomEmoji("ws-1")).rejects.toThrow();
    });
  });

  describe("uploadCustomEmoji", () => {
    it("posts the name and file as multipart", async () => {
      mockFetch.mockResolvedValue(json(SHIPIT, 201));
      const file = new Blob(["GIF89a"], { type: "image/gif" });
      await expect(
        uploadCustomEmoji("ws-1", "shipit", file, "shipit.gif"),
      ).resolves.toEqual(SHIPIT);
      const [url, init] = mockFetch.mock.calls[0];
      expect(String(url)).toMatch(/\/workspaces\/ws-1\/chat\/emoji$/);
      expect(init?.method).toBe("POST");
      const form = init?.body as FormData;
      expect(form.get("name")).toBe("shipit");
      expect((form.get("file") as File).name).toBe("shipit.gif");
    });

    it("keeps the server's words for a refused name", async () => {
      mockFetch.mockResolvedValue(
        json({ message: "An emoji with that name already exists" }, 409),
      );
      await expect(
        uploadCustomEmoji("ws-1", "shipit", new Blob(["x"])),
      ).rejects.toThrow("An emoji with that name already exists");
    });

    it.each([
      [413, "256 KB or smaller"],
      [429, "uploading too quickly"],
    ])("explains a %i", async (status, text) => {
      mockFetch.mockResolvedValue(json({}, status));
      await expect(
        uploadCustomEmoji("ws-1", "shipit", new Blob(["x"])),
      ).rejects.toThrow(text);
    });
  });

  describe("deleteCustomEmoji", () => {
    it("deletes by id", async () => {
      mockFetch.mockResolvedValue(new Response(null, { status: 204 }));
      await deleteCustomEmoji("ws-1", SHIPIT.id);
      const [url, init] = mockFetch.mock.calls[0];
      expect(String(url)).toMatch(
        new RegExp(`/workspaces/ws-1/chat/emoji/${SHIPIT.id}$`),
      );
      expect(init?.method).toBe("DELETE");
    });

    it("explains a 403", async () => {
      mockFetch.mockResolvedValue(json({}, 403));
      await expect(deleteCustomEmoji("ws-1", SHIPIT.id)).rejects.toThrow(
        "Only the person who added this emoji or the workspace owner",
      );
    });
  });
});
