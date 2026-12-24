import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type { Document } from "@yorkie-js/react";
import {
  deckSlideHeight,
  buildElementWorldLookup,
  resolveSlideAnchor,
  slideAnchorAt,
} from "@wafflebase/slides";

import { useCommentThreads } from "@/components/comments/use-comment-threads";
import { useWorkspaceMembers } from "@/components/comments/use-workspace-members";
import { usePanelsDocked } from "@/lib/breakpoints";
import type { CommentAuthor, SlideAnchor, Thread } from "@/types/comments";
import type { YorkieSlidesRoot } from "@/types/slides-document";
import type { YorkieSlidesStore } from "../yorkie-slides-store";
import { SlidesCommentStore } from "./slides-comment-store";
import {
  SlidesCommentsContext,
  type CommentTarget,
  type SlidesComments,
  type SlidesCommentsView,
  type ThreadPlace,
} from "./slides-comments-context";

const NO_PLACES: ReadonlyMap<string, ThreadPlace> = new Map();

/** Resolve every thread against the live deck, reading only their slides. */
function placeThreads(
  deck: YorkieSlidesStore,
  threads: readonly Thread<SlideAnchor>[],
): ReadonlyMap<string, ThreadPlace> {
  if (threads.length === 0) return NO_PLACES;
  const slides = deck.readSlides(new Set(threads.map((t) => t.anchor.slideId)));
  const lookups = new Map(slides.map((s) => [s.id, buildElementWorldLookup(s.elements)]));
  return new Map(
    threads.map(({ id, anchor }) => {
      const { slide, point, orphan, quote } = resolveSlideAnchor(
        anchor,
        slides,
        lookups.get(anchor.slideId),
      );
      return [id, { slideIndex: slide?.index, point, orphan, quote }];
    }),
  );
}

/**
 * A deck's comments, shared by the header toggle, the side panel and the pins
 * on the slide. Mounted by the route's layout, which owns the panel slot and
 * hands down the store of the view it mounts.
 *
 * Threads are read by everyone who can open the deck. Only a signed-in reader
 * who may edit it writes them, as in a word-processor document.
 */
export function SlidesCommentsProvider({
  doc,
  store,
  documentId,
  workspaceId,
  user,
  readOnly = false,
  panel: [panelOpen, setPanelOpen],
  children,
}: {
  doc: Document<YorkieSlidesRoot> | undefined;
  store: YorkieSlidesStore | null;
  /** Names the deck in notifications; a share link sends none. */
  documentId?: string;
  workspaceId?: string;
  user?: { id: number; username: string; photo?: string | null } | null;
  readOnly?: boolean;
  panel: readonly [boolean, (open: boolean) => void];
  children: ReactNode;
}) {
  const commentStore = useMemo(
    () => (doc ? new SlidesCommentStore(doc) : null),
    [doc],
  );
  useEffect(() => () => commentStore?.dispose(), [commentStore]);

  const author = useMemo<CommentAuthor | null>(
    () =>
      user
        ? {
            userId: String(user.id),
            username: user.username,
            ...(user.photo && { photo: user.photo }),
          }
        : null,
    [user],
  );
  const canComment = author !== null && !readOnly;
  const members = useWorkspaceMembers(workspaceId);
  const ops = useCommentThreads({
    store: commentStore,
    author,
    readOnly,
    documentId,
  });
  const { threads, addThread } = ops;

  const [places, setPlaces] = useState(NO_PLACES);
  const [slideHeight, setSlideHeight] = useState(() => deckSlideHeight({}));
  useEffect(() => {
    if (!store) return;
    let signature = "";
    const refresh = () => {
      setSlideHeight(deckSlideHeight(store.readMeta()));
      const next = placeThreads(store, threads);
      const nextSignature = JSON.stringify([...next]);
      if (nextSignature === signature) return;
      signature = nextSignature;
      setPlaces(next);
    };
    refresh();
    return store.onChange(refresh);
  }, [store, threads]);

  const docked = usePanelsDocked();
  const viewRef = useRef<SlidesCommentsView | null>(null);
  const [activeThreadId, setActiveThreadId] = useState<string | null>(null);
  const [pending, setPending] = useState<SlideAnchor | null>(null);

  const openThread = useCallback(
    (thread: Thread<SlideAnchor>) => {
      setPending(null);
      setActiveThreadId(thread.id);
      setPanelOpen(true);
      const { slideId } = thread.anchor;
      if (store?.readSlides(new Set([slideId])).length) {
        viewRef.current?.showSlide(slideId);
      }
    },
    [setPanelOpen, store],
  );
  const startComment = useCallback(
    (target?: CommentTarget) => {
      const at = target ?? viewRef.current?.current();
      if (!canComment || !store || !at) return;
      // None while a layout is being edited: that slide is not in the deck.
      const [slide] = store.readSlides(new Set([at.slideId]));
      const anchor = slide && (slideAnchorAt(slide, at) ?? slideAnchorAt(slide));
      if (!anchor) return;
      // A bottom sheet would cover the composer on the slide.
      if (!docked) setPanelOpen(false);
      setActiveThreadId(null);
      setPending(anchor);
    },
    [canComment, store, docked, setPanelOpen],
  );
  const submitComment = useCallback(
    async (body: string) => {
      if (!pending) return;
      const id = await addThread(pending, body);
      setPending(null);
      if (id) setActiveThreadId(id);
    },
    [pending, addThread],
  );

  const value: SlidesComments = {
    ...ops,
    canComment,
    currentUserId: author?.userId,
    members,
    places,
    slideHeight,
    panelOpen,
    setPanelOpen,
    activeThreadId,
    openThread,
    closeThread: () => setActiveThreadId(null),
    pending: canComment ? pending : null,
    startComment,
    cancelComment: () => setPending(null),
    submitComment,
    viewRef,
  };
  return (
    <SlidesCommentsContext.Provider value={value}>
      {children}
    </SlidesCommentsContext.Provider>
  );
}
