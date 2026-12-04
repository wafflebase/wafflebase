import {
  useEffect,
  useRef,
  useState,
  type Dispatch,
  type SetStateAction,
} from "react";
import { useOnePanelOnMobile } from "./side-panel-layout";

type Panel = "comments" | "history" | "chat";
type PanelState = Record<Panel, boolean>;

const CLOSED: PanelState = { comments: false, history: false, chat: false };

/**
 * Whether the right-hand slot last showed chat, kept in `localStorage` once
 * per browser: it is a way of working, not a property of a workspace. A
 * convenience only: storage can be missing or throw, and every access is
 * guarded.
 */
const CHAT_OPEN_KEY = "wafflebase:chat-panel-open";

function readChatOpen(): boolean {
  try {
    return window.localStorage.getItem(CHAT_OPEN_KEY) === "1";
  } catch {
    return false;
  }
}

function writeChatOpen(open: boolean): void {
  try {
    if (open) window.localStorage.setItem(CHAT_OPEN_KEY, "1");
    else window.localStorage.removeItem(CHAT_OPEN_KEY);
  } catch {
    // A convenience only.
  }
}

/**
 * `MOBILE_BREAKPOINT` from `@/hooks/use-mobile`, restated rather than
 * imported: editor tests mock that module with only `useIsMobile`, and a
 * missing export on a mock throws. A test pins the two together.
 */
export const DESKTOP_MIN_WIDTH = 768;

/**
 * Whether an editor opens with chat: when it was open last time, but only
 * on a desktop. The width is read directly because `useIsMobile` starts
 * `false`; on a phone the panel is a bottom sheet and never opens by itself.
 */
export function restoreChatPanel(isMobile: boolean): boolean {
  const desktop = !isMobile && window.innerWidth >= DESKTOP_MIN_WIDTH;
  return desktop && readChatOpen();
}

function initialPanels(isMobile: boolean): PanelState {
  return restoreChatPanel(isMobile) ? { ...CLOSED, chat: true } : CLOSED;
}

/**
 * Records every change to whether chat holds the right-hand slot. Only a
 * change is written: an editor that opens without restoring (on a phone)
 * must not erase what a desktop remembered. Slides keeps its own panel
 * union, so it calls this directly instead of going through
 * `useRightPanels`.
 */
export function useRememberChatPanel(chatOpen: boolean): void {
  const written = useRef(chatOpen);
  useEffect(() => {
    if (written.current === chatOpen) return;
    written.current = chatOpen;
    writeChatOpen(chatOpen);
  }, [chatOpen]);
}

export interface RightPanels {
  commentsOpen: boolean;
  setCommentsOpen: Dispatch<SetStateAction<boolean>>;
  historyOpen: boolean;
  setHistoryOpen: Dispatch<SetStateAction<boolean>>;
  chatOpen: boolean;
  setChatOpen: Dispatch<SetStateAction<boolean>>;
}

/**
 * Opening `panel` in `state`. Chat takes the right-hand slot on its own:
 * opening it closes comments and history, and opening either of those closes
 * chat. Comments and history keep their old relationship with each other —
 * docked side by side on desktop, one at a time on a phone, which
 * `useOnePanelOnMobile` decides.
 */
function withPanel(state: PanelState, panel: Panel, open: boolean): PanelState {
  if (state[panel] === open) return state;
  if (!open) return { ...state, [panel]: false };
  if (panel === "chat") return { ...CLOSED, chat: true };
  return { ...state, chat: false, [panel]: true };
}

/**
 * The editor's right-hand slot: comments, version history and chat. Every
 * document detail page holds its panel flags here rather than in separate
 * `useState`s, so the rule for who shares the slot lives in one place. The
 * setters take a value or an updater, like `useState`'s, and are stable.
 *
 * Whether chat is open is remembered across editors (see `initialPanels`).
 * Every change to it is written, whatever made it — the toggle, a `?chat=`
 * link, or comments or history taking the slot — so the memory always says
 * what the slot last showed and never fights the slot rule.
 */
export function useRightPanels(isMobile: boolean): RightPanels {
  const [state, setState] = useState(() => initialPanels(isMobile));

  useRememberChatPanel(state.chat);

  const [setters] = useState(() => {
    const setter =
      (panel: Panel): Dispatch<SetStateAction<boolean>> =>
      (action) =>
        setState((s) =>
          withPanel(
            s,
            panel,
            typeof action === "function" ? action(s[panel]) : action,
          ),
        );
    return {
      comments: setter("comments"),
      history: setter("history"),
      chat: setter("chat"),
    };
  });

  useOnePanelOnMobile(
    isMobile,
    [state.comments, setters.comments],
    [state.history, setters.history],
  );

  return {
    commentsOpen: state.comments,
    setCommentsOpen: setters.comments,
    historyOpen: state.history,
    setHistoryOpen: setters.history,
    chatOpen: state.chat,
    setChatOpen: setters.chat,
  };
}
