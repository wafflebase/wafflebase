import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PANEL_DOCK_MIN_WIDTH } from "@/lib/breakpoints";
import { useRightPanels } from "../use-right-panels";

const CHAT_KEY = "wafflebase:chat-panel-open";

function open(result: { current: ReturnType<typeof useRightPanels> }) {
  const { commentsOpen, historyOpen, chatOpen } = result.current;
  return { comments: commentsOpen, history: historyOpen, chat: chatOpen };
}

describe("useRightPanels", () => {
  it("starts with every panel closed", () => {
    const { result } = renderHook(() => useRightPanels(false));
    expect(open(result)).toEqual({ comments: false, history: false, chat: false });
  });

  it("closes comments and history when chat opens", () => {
    const { result } = renderHook(() => useRightPanels(false));
    act(() => result.current.setCommentsOpen(true));
    act(() => result.current.setHistoryOpen(true));
    act(() => result.current.setChatOpen(true));
    expect(open(result)).toEqual({ comments: false, history: false, chat: true });
  });

  it("closes chat when comments or history opens", () => {
    const { result } = renderHook(() => useRightPanels(false));
    act(() => result.current.setChatOpen(true));
    act(() => result.current.setCommentsOpen(true));
    expect(open(result)).toEqual({ comments: true, history: false, chat: false });

    act(() => result.current.setChatOpen(true));
    act(() => result.current.setHistoryOpen(true));
    expect(open(result)).toEqual({ comments: false, history: true, chat: false });
  });

  it("keeps comments and history open together on desktop", () => {
    const { result } = renderHook(() => useRightPanels(false));
    act(() => result.current.setCommentsOpen(true));
    act(() => result.current.setHistoryOpen(true));
    expect(open(result)).toEqual({ comments: true, history: true, chat: false });
  });

  it("keeps only the latest of comments and history on a phone", () => {
    const { result } = renderHook(() => useRightPanels(true));
    act(() => result.current.setCommentsOpen(true));
    act(() => result.current.setHistoryOpen(true));
    expect(open(result)).toEqual({ comments: false, history: true, chat: false });
  });

  it("gives a form's fields the slot to themselves", () => {
    const { result } = renderHook(() => useRightPanels(false));
    act(() => result.current.setCommentsOpen(true));
    act(() => result.current.setFieldsOpen(true));
    expect(open(result)).toEqual({ comments: false, history: false, chat: false });
    expect(result.current.fieldsOpen).toBe(true);
    act(() => result.current.setHistoryOpen(true));
    expect(result.current.fieldsOpen).toBe(false);
    act(() => result.current.setFieldsOpen(true));
    act(() => result.current.setChatOpen(true));
    expect(result.current.fieldsOpen).toBe(false);
  });

  it("accepts an updater, as useState's setter does", () => {
    const { result } = renderHook(() => useRightPanels(false));
    act(() => result.current.setCommentsOpen((v) => !v));
    expect(result.current.commentsOpen).toBe(true);
    act(() => result.current.setChatOpen(true));
    act(() => result.current.setChatOpen((v) => !v));
    expect(open(result)).toEqual({ comments: false, history: false, chat: false });
  });

  it("closing a panel leaves the others alone", () => {
    const { result } = renderHook(() => useRightPanels(false));
    act(() => result.current.setCommentsOpen(true));
    act(() => result.current.setHistoryOpen(true));
    act(() => result.current.setHistoryOpen(false));
    expect(open(result)).toEqual({ comments: true, history: false, chat: false });
  });

  it("keeps setter identity across renders", () => {
    const { result, rerender } = renderHook(() => useRightPanels(false));
    const first = result.current;
    act(() => result.current.setCommentsOpen(true));
    rerender();
    expect(result.current.setCommentsOpen).toBe(first.setCommentsOpen);
    expect(result.current.setChatOpen).toBe(first.setChatOpen);
  });

  describe("chat panel memory", () => {
    const desktopWidth = window.innerWidth;

    function setWidth(width: number) {
      Object.defineProperty(window, "innerWidth", {
        configurable: true,
        writable: true,
        value: width,
      });
    }

    beforeEach(() => window.localStorage.clear());
    afterEach(() => {
      setWidth(desktopWidth);
      vi.restoreAllMocks();
      window.localStorage.clear();
    });

    it("restores chat only where panels dock, as SIDE_PANEL_CLASS does", () => {
      window.localStorage.setItem(CHAT_KEY, "1");
      setWidth(PANEL_DOCK_MIN_WIDTH);
      expect(renderHook(() => useRightPanels(false)).result.current.chatOpen).toBe(true);
      setWidth(PANEL_DOCK_MIN_WIDTH - 1);
      expect(renderHook(() => useRightPanels(false)).result.current.chatOpen).toBe(false);
    });

    it("never reopens chat at 700px, where it would be a bottom sheet", () => {
      setWidth(700);
      window.localStorage.setItem(CHAT_KEY, "1");
      expect(renderHook(() => useRightPanels(false)).result.current.chatOpen).toBe(false);
    });

    it("keeps one of comments and history at 700px, both at 800px", () => {
      setWidth(700);
      const narrow = renderHook(() => useRightPanels(false)).result;
      act(() => narrow.current.setCommentsOpen(true));
      act(() => narrow.current.setHistoryOpen(true));
      expect(open(narrow)).toEqual({ comments: false, history: true, chat: false });

      setWidth(800);
      const wide = renderHook(() => useRightPanels(false)).result;
      act(() => wide.current.setCommentsOpen(true));
      act(() => wide.current.setHistoryOpen(true));
      expect(open(wide)).toEqual({ comments: true, history: true, chat: false });
    });

    it("reopens chat on a desktop when it was open last time", () => {
      setWidth(1280);
      window.localStorage.setItem(CHAT_KEY, "1");
      const { result } = renderHook(() => useRightPanels(false));
      expect(open(result)).toEqual({ comments: false, history: false, chat: true });
    });

    it("never reopens chat at phone width, even before isMobile settles", () => {
      setWidth(390);
      window.localStorage.setItem(CHAT_KEY, "1");
      const { result } = renderHook(() => useRightPanels(false));
      expect(result.current.chatOpen).toBe(false);
      // Not restoring is not a change: the desktop memory survives.
      expect(window.localStorage.getItem(CHAT_KEY)).toBe("1");
    });

    it("never reopens chat when the caller says it is a phone", () => {
      setWidth(1280);
      window.localStorage.setItem(CHAT_KEY, "1");
      const { result } = renderHook(() => useRightPanels(true));
      expect(result.current.chatOpen).toBe(false);
    });

    it("remembers each toggle of the chat panel", () => {
      const { result } = renderHook(() => useRightPanels(false));
      expect(window.localStorage.getItem(CHAT_KEY)).toBeNull();
      act(() => result.current.setChatOpen(true));
      expect(window.localStorage.getItem(CHAT_KEY)).toBe("1");
      act(() => result.current.setChatOpen((v) => !v));
      expect(window.localStorage.getItem(CHAT_KEY)).toBeNull();
    });

    it("forgets chat when comments or history takes the slot", () => {
      const { result } = renderHook(() => useRightPanels(false));
      act(() => result.current.setChatOpen(true));
      act(() => result.current.setCommentsOpen(true));
      expect(window.localStorage.getItem(CHAT_KEY)).toBeNull();

      act(() => result.current.setChatOpen(true));
      act(() => result.current.setHistoryOpen(true));
      expect(window.localStorage.getItem(CHAT_KEY)).toBeNull();
    });

    it("keeps working when storage throws", () => {
      vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
        throw new Error("denied");
      });
      vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
        throw new Error("denied");
      });
      vi.spyOn(Storage.prototype, "removeItem").mockImplementation(() => {
        throw new Error("denied");
      });
      const { result } = renderHook(() => useRightPanels(false));
      expect(result.current.chatOpen).toBe(false);
      act(() => result.current.setChatOpen(true));
      expect(result.current.chatOpen).toBe(true);
      act(() => result.current.setChatOpen(false));
      expect(result.current.chatOpen).toBe(false);
    });
  });
});
