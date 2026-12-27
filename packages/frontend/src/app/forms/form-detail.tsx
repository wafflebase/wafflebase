import { Navigate, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  useCallback,
  useEffect,
  useMemo,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { usePresences } from "@yorkie-js/react";
import { toast } from "sonner";
import { IconChevronLeft, IconHistory } from "@tabler/icons-react";
import type { FormDefinition, FormQuestion, SectionTarget } from "@wafflebase/core/forms";
import { fetchMe } from "@/api/auth";
import { fetchDocument } from "@/api/documents";
import { fetchWorkspaces, type Workspace } from "@/api/workspaces";
import {
  fetchFormStatus,
  fetchPublishedFormDefinition,
  formRespondUrl,
  linkFormSheet,
  publishForm,
  setFormAccepting,
} from "@/api/forms";
import { userFacingError } from "@/api/http-error";
import { useDocumentRename } from "@/hooks/use-document-rename";
import { useWorkspaceNavItems } from "@/hooks/use-workspace-nav-items";
import { useIsMobile } from "@/hooks/use-mobile";
import { usePanelsDocked } from "@/lib/breakpoints";
import { setPageTitle } from "@/lib/page-title";
import { lazyWithRetry } from "@/lib/lazy-with-retry";
import { cn } from "@/lib/utils";
import { Loader } from "@/components/loader";
import { ChunkBoundary } from "@/components/chunk-boundary";
import { SidebarInset, SidebarProvider } from "@/components/ui/sidebar";
import { AppSidebar } from "@/components/app-sidebar";
import { HeaderPanelToggle, SiteHeader } from "@/components/site-header";
import { UserPresence } from "@/components/user-presence";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { useRightPanels } from "@/components/use-right-panels";
import { ChatPanelProvider } from "@/components/chat/chat-panel-provider";
import { ChatPanelToggle, LazyChatPanel } from "@/components/chat/chat-panel-slot";
import { LazyHistoryPanel as HistoryPanel } from "@/components/history/history-panel-lazy";
import { CollabDocumentProvider } from "@/components/collab-document-provider";
import { useDocumentListPath } from "@/app/files/use-documents-path";
import {
  workspaceDocumentsPath,
  workspaceHomePath,
} from "@/app/workspaces/workspace-paths";
import {
  browserTimeZone,
  formUserColor,
  initialFormRoot,
  normalizeFormRoot,
  type FormPresence,
} from "@/types/form-document";
import { registerThumbnailSource } from "@/lib/thumbnail-capture";
import { useThumbnailAutoCapture } from "@/hooks/use-thumbnail-auto-capture";
import { FormStore } from "./form-store";
import { loadFormThumbnailFonts, renderFormThumbnail } from "./form-thumbnail";
import { useFormDefinition, useFormDocSelector } from "./use-form-document";
import { FORM_ROW_ID, FormOutline, type OutlinePeer } from "./form-outline";
import { FormInspector } from "./form-inspector";
import { FormPreview, type PreviewDevice } from "./form-preview";
import { FormThemePanel } from "./form-theme-panel";
import { FormSettingsTab } from "./form-settings-tab";
import { FormHeaderActions, type PublishState } from "./form-header-actions";
import { AddEditors, type AddEditorsHandle } from "./add-editors";
import { DiscardChangesDialog } from "./discard-changes-dialog";
import { formPublishMessages } from "./publish.messages";
import type { SendFormInfo } from "./send-form-popover";
import { BranchWarningsDialog } from "./branch-warnings-dialog";
import {
  buildOutline,
  canonicalJson,
  countBranchWarnings,
  pageHasLint,
} from "./form-outline-model";
import {
  countFormDraftChanges,
  describeFormDraftDiff,
  diffFormDefinitions,
} from "./form-draft-diff";
import { FormShortcutsHelp } from "./form-shortcuts-help";
import { isShortcutSheetKey } from "./form-shortcut-key";
import { isImeKeyEvent, isModPressed, keyMatches } from "@wafflebase/core/keymap";
import { copyText } from "@wafflebase/core/clipboard";
import { formsMessages } from "./messages";

// Lazy: the Responses tab (WP5) draws charts and pages through rows, none of
// which the builder needs until the tab is opened.
const FormResponsesTab = lazyWithRetry(() =>
  import("./responses/form-responses-tab").then((module) => ({
    default: module.FormResponsesTab,
  })),
);

type FormTab = "questions" | "responses" | "settings";

const FORM_TABS: readonly FormTab[] = ["questions", "responses", "settings"];

/**
 * `?tab=` as a builder tab; a response notification links `?tab=responses`.
 * The URL is the tab's only state, so reload, Back and Forward keep it.
 */
function tabFromParam(value: string | null): FormTab {
  return FORM_TABS.includes(value as FormTab) ? (value as FormTab) : "questions";
}

const OUTLINE_COLLAPSED_KEY = "wafflebase:forms:outline-collapsed";
/**
 * From here the preview docks beside the outline and inspector. Below it the
 * preview leaves the row for the header's Preview (a sheet), so the outline
 * keeps its labels: titles and branch badges matter more while building
 * than a live preview does.
 */
const PREVIEW_DOCK_QUERY = "(min-width: 1280px)";

function readCollapsed(): boolean {
  try {
    return window.localStorage.getItem(OUTLINE_COLLAPSED_KEY) === "1";
  } catch {
    return false;
  }
}

function writeCollapsed(value: boolean): void {
  try {
    window.localStorage.setItem(OUTLINE_COLLAPSED_KEY, value ? "1" : "0");
  } catch {
    // Private mode or blocked storage: the preference just does not stick.
  }
}

function useMediaQuery(query: string): boolean {
  const subscribe = useCallback(
    (onChange: () => void) => {
      if (typeof window === "undefined" || !window.matchMedia) return () => {};
      const mql = window.matchMedia(query);
      mql.addEventListener("change", onChange);
      return () => mql.removeEventListener("change", onChange);
    },
    [query],
  );
  return useSyncExternalStore(
    subscribe,
    () => (typeof window !== "undefined" && window.matchMedia ? window.matchMedia(query).matches : false),
    () => false,
  );
}

/**
 * The outline plus peers' selections. Its own component so presence events
 * re-render only the outline, never the layout around it.
 */
function OutlineWithPeers(props: Omit<Parameters<typeof FormOutline>[0], "peers">) {
  const presences = usePresences<FormPresence>();
  const doc = useFormDocSelector((s) => s.doc);
  const peers = useMemo(() => {
    const others = new Set(doc?.getOthersPresences().map((p) => p.clientID) ?? []);
    const map = new Map<string, OutlinePeer[]>();
    for (const { clientID, presence } of presences) {
      if (!others.has(clientID) || !presence?.selectedItemId) continue;
      const list = map.get(presence.selectedItemId) ?? [];
      list.push({
        clientID,
        name: presence.username || "",
        color: presence.color || formUserColor(presence.username || clientID),
      });
      map.set(presence.selectedItemId, list);
    }
    return map;
  }, [presences, doc]);
  return <FormOutline {...props} peers={peers} />;
}

function FormLayout({ documentId }: { documentId: string }) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const doc = useFormDocSelector((s) => s.doc);
  const docLoading = useFormDocSelector((s) => s.loading);
  const docError = useFormDocSelector((s) => s.error);
  const definition = useFormDefinition(doc);
  const store = useMemo(() => (doc ? new FormStore(doc) : null), [doc]);
  const msg = formsMessages();

  // The form's picture for the document list and "Publish as template":
  // drawn from the definition (`form-thumbnail.ts`), the same drawing the
  // offline template renderer makes. Read at capture time, never cached.
  useEffect(() => {
    if (!doc) return;
    // Waits for the bundled faces first, so the card never falls back to
    // whatever fonts this machine has; a failed load still draws.
    return registerThumbnailSource(documentId, async () => {
      const definition = normalizeFormRoot(JSON.parse(doc.getRoot().toJSON()));
      await loadFormThumbnailFonts(definition).catch(() => undefined);
      return renderFormThumbnail(definition);
    });
  }, [doc, documentId]);
  useThumbnailAutoCapture(documentId, { doc, enabled: true });

  const isMobile = useIsMobile();
  const docked = usePanelsDocked();
  const previewDocked = useMediaQuery(PREVIEW_DOCK_QUERY) && docked;
  const { historyOpen, setHistoryOpen, chatOpen, setChatOpen } = useRightPanels(isMobile);
  const [historyResetToken, setHistoryResetToken] = useState(0);

  const [searchParams, setSearchParams] = useSearchParams();
  const tabParam = searchParams.get("tab");
  const tab = tabFromParam(tabParam);
  // A user's tab change is a history entry, so Back returns to the last tab.
  const setTab = useCallback(
    (next: FormTab) => {
      if (next === tab) return;
      setSearchParams((prev) => {
        const params = new URLSearchParams(prev);
        params.set("tab", next);
        return params;
      });
    },
    [tab, setSearchParams],
  );
  // Landing without a valid `?tab=` writes the shown tab in place, so the
  // first Back leaves the form instead of stepping to the same tab.
  useEffect(() => {
    if (tabParam === tab) return;
    setSearchParams(
      (prev) => {
        const params = new URLSearchParams(prev);
        params.set("tab", tab);
        return params;
      },
      { replace: true },
    );
  }, [tabParam, tab, setSearchParams]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [focusToken, setFocusToken] = useState(0);
  const [collapsed, setCollapsed] = useState(readCollapsed);
  const [sendOpen, setSendOpen] = useState(false);
  const [discardOpen, setDiscardOpen] = useState(false);
  const [branchConfirmOpen, setBranchConfirmOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const addEditors = useRef<AddEditorsHandle>(null);
  const [device, setDevice] = useState<PreviewDevice>("phone");
  const [themeOpen, setThemeOpen] = useState(false);
  const [previewOverlay, setPreviewOverlay] = useState(false);
  const [mobileInspector, setMobileInspector] = useState(false);
  const mainRef = useRef<HTMLDivElement>(null);
  const tabIdPrefix = `form-tab${useId().replace(/:/g, "")}`;

  const { data: documentData, isError: isDocumentError } = useQuery({
    queryKey: ["document", documentId],
    queryFn: () => fetchDocument(documentId),
    retry: false,
  });
  const { data: currentUser } = useQuery({
    queryKey: ["me"],
    queryFn: fetchMe,
    retry: false,
    staleTime: 5 * 60 * 1000,
  });
  const { data: workspaces = [] } = useQuery<Workspace[]>({
    queryKey: ["workspaces"],
    queryFn: fetchWorkspaces,
  });

  const workspaceId = documentData?.workspaceId;
  const currentWorkspace = workspaces.find((w) => w.id === workspaceId);
  const workspaceSlug = currentWorkspace?.slug;
  const documentsPath = useDocumentListPath(documentData);
  const fallbackSlug = workspaceSlug ?? workspaces[0]?.slug;
  const items = useWorkspaceNavItems(workspaceSlug);

  useEffect(() => {
    setPageTitle(
      documentData?.title ? formsMessages().pageTitle(documentData.title) : "Wafflebase",
    );
  }, [documentData?.title]);

  useEffect(() => {
    if (isDocumentError) {
      toast.error(formsMessages().notFound);
      navigate(fallbackSlug ? workspaceDocumentsPath(fallbackSlug) : "/documents", {
        replace: true,
      });
    }
  }, [isDocumentError, navigate, fallbackSlug]);

  const statusKey = useMemo(() => ["form-status", workspaceId, documentId], [workspaceId, documentId]);
  const { data: status } = useQuery({
    queryKey: statusKey,
    queryFn: () => fetchFormStatus(workspaceId!, documentId),
    enabled: !!workspaceId,
    retry: false,
  });
  const publication = status?.publication ?? null;

  const publishedKey = useMemo(
    () => ["forms", "published", publication?.publicId, publication?.version],
    [publication?.publicId, publication?.version],
  );
  const { data: publishedDefinition } = useQuery({
    queryKey: publishedKey,
    queryFn: () => fetchPublishedFormDefinition(publication!.publicId),
    enabled: !!publication,
    retry: false,
    staleTime: Infinity,
  });

  const normalizedPublished = useMemo(
    () => (publishedDefinition ? normalizeFormRoot(publishedDefinition) : null),
    [publishedDefinition],
  );
  const draft = useMemo(() => {
    if (!publication || !normalizedPublished || !definition) return false;
    return canonicalJson(definition) !== canonicalJson(normalizedPublished);
  }, [publication, normalizedPublished, definition]);
  // "2 questions and the theme changed since the last publish", for the
  // Publish changes tooltip.
  // and how many there are, for "Publish 3 changes".
  const changes = useMemo(() => {
    if (!draft || !definition || !normalizedPublished) return null;
    const t = formPublishMessages();
    const diff = diffFormDefinitions(definition, normalizedPublished);
    const summary = describeFormDraftDiff(diff, {
      questions: t.changedQuestions,
      sections: t.changedSections,
      title: t.changedTitle,
      description: t.changedDescription,
      order: t.changedOrder,
      theme: t.changedTheme,
      settings: t.changedSettings,
      summary: t.changedSummary,
    });
    return { summary, count: countFormDraftChanges(diff) };
  }, [draft, definition, normalizedPublished]);
  // Publish asks first while the outline carries branching warnings.
  const branchWarnings = useMemo(
    () => (definition ? countBranchWarnings(definition) : 0),
    [definition],
  );

  // A new form's respondents should see its document title, not "Untitled":
  // seed the definition title once, only while it is still empty.
  const seededTitle = useRef(false);
  useEffect(() => {
    if (seededTitle.current || !store || !definition || !documentData?.title) return;
    seededTitle.current = true;
    if (definition.title === "") store.setTitle(documentData.title);
  }, [store, definition, documentData?.title]);

  // The response sheet writes Timestamp in the form's time zone. A new form
  // gets its creator's from `initialFormRoot`; one created before the field
  // existed takes the first editor's to open it, once.
  const seededTimeZone = useRef(false);
  useEffect(() => {
    if (seededTimeZone.current || !store || !definition) return;
    seededTimeZone.current = true;
    if (definition.settings.timeZone) return;
    const timeZone = browserTimeZone();
    if (timeZone) store.setSettings({ timeZone });
  }, [store, definition]);

  // Open on the first question, as Google does; a brand-new form also puts
  // the caret in its title.
  useEffect(() => {
    if (selectedId !== null || !definition) return;
    const first = definition.items[0];
    setSelectedId(first ? first.id : FORM_ROW_ID);
    const untouched =
      definition.items.length === 1 && first?.kind === "question" && first.title === "";
    if (untouched && !isMobile) setFocusToken((n) => n + 1);
  }, [definition, selectedId, isMobile]);

  // A peer may delete the selected item; fall back to the form row.
  useEffect(() => {
    if (!definition || !selectedId || selectedId === FORM_ROW_ID) return;
    if (!definition.items.some((i) => i.id === selectedId)) setSelectedId(FORM_ROW_ID);
  }, [definition, selectedId]);

  useEffect(() => {
    store?.setSelectedItem(selectedId && selectedId !== FORM_ROW_ID ? selectedId : null);
  }, [store, selectedId]);

  const handleRenameDocument = useDocumentRename(documentId);
  const handleRename = useCallback(
    async (title: string) => {
      const previous = documentData?.title;
      await handleRenameDocument(title);
      // Keep the respondent-facing title in step while it still mirrors the
      // document title; a deliberately different form title is left alone.
      if (store && definition && (definition.title === "" || definition.title === previous)) {
        store.setTitle(title);
      }
    },
    [handleRenameDocument, documentData?.title, store, definition],
  );

  const handleHistoryRestored = useCallback(() => {
    try {
      doc?.clearHistory();
    } catch {
      // Best-effort: the document may already be detached.
    }
    setHistoryResetToken((t) => t + 1);
  }, [doc]);

  // The first publish also links a new response sheet when none is linked
  // yet, so an author never meets the sheet question before having a form,
  // and opens Send so the respond link is in hand. A failed link leaves the
  // form published and the unlinked banner up.
  const publishMutation = useMutation({
    mutationFn: async () => {
      const first = !publication;
      let next = await publishForm(workspaceId!, documentId);
      queryClient.setQueryData(statusKey, next);
      if (first && !next.link) {
        try {
          next = await linkFormSheet(workspaceId!, documentId);
        } catch (err) {
          toast.error(userFacingError(err, msg.settings.linkFailed));
        }
      }
      return { next, first };
    },
    onSuccess: ({ next, first }) => {
      queryClient.setQueryData(statusKey, next);
      void queryClient.invalidateQueries({ queryKey: ["forms", "published"] });
      if (first && next.publication) {
        setSendOpen(true);
        return;
      }
      const publicId = next.publication?.publicId;
      toast.success(msg.header.published, {
        action: publicId
          ? { label: msg.header.copyLink, onClick: () => void copyLink(publicId) }
          : undefined,
      });
    },
    onError: (err) => toast.error(userFacingError(err, msg.header.publishFailed)),
  });

  const linkMutation = useMutation({
    mutationFn: (sheetId?: string) => linkFormSheet(workspaceId!, documentId, sheetId),
    onSuccess: (next) => {
      queryClient.setQueryData(statusKey, next);
      toast.success(msg.settings.linked);
    },
    onError: (err) => toast.error(userFacingError(err, msg.settings.linkFailed)),
  });

  // Reopen from the Send popover's closed warning: the live publication
  // first, then the draft, so the next publish keeps it open (the Settings
  // switch does the same pair).
  const reopenMutation = useMutation({
    mutationFn: () => setFormAccepting(workspaceId!, documentId, true),
    onSuccess: (next) => {
      store?.setSettings({ accepting: true });
      queryClient.setQueryData(statusKey, next);
      void queryClient.invalidateQueries({ queryKey: statusKey });
      // The live toggle changes the published definition without a new
      // version, so the cached copy would read as a draft change.
      void queryClient.invalidateQueries({ queryKey: ["forms", "published"] });
      toast.success(msg.settings.acceptingOpened);
    },
    onError: (err) => toast.error(userFacingError(err, msg.settings.acceptingFailed)),
  });

  // Discard changes reads the published definition fresh rather than from
  // the cache: a live Accepting toggle changes it without a new version.
  // The draft it replaces is kept for the toast's Undo, which writes it back
  // whole (`store.undo()` would revert this author's last edit, not
  // necessarily the discard).
  const discardMutation = useMutation({
    mutationFn: () =>
      queryClient.fetchQuery({
        queryKey: publishedKey,
        queryFn: () => fetchPublishedFormDefinition(publication!.publicId),
        staleTime: 0,
      }),
    onSuccess: (published) => {
      if (!store || !doc) return;
      const t = formPublishMessages();
      const snapshot = normalizeFormRoot(JSON.parse(doc.getRoot().toJSON()));
      store.replaceDefinition(normalizeFormRoot(published));
      toast.success(t.discarded, {
        action: { label: t.undo, onClick: () => store.replaceDefinition(snapshot) },
      });
    },
    onError: (err) => toast.error(userFacingError(err, formPublishMessages().discardFailed)),
  });

  const copyLink = useCallback(
    async (publicId: string) => {
      try {
        await copyText(formRespondUrl(publicId));
        toast.success(formsMessages().header.linkCopied);
      } catch {
        // Send holds the link in a field that selects itself on focus.
        toast.error(formPublishMessages().copyFailed);
        setSendOpen(true);
      }
    },
    [],
  );

  // Preview is always the draft, in app; the live page opens from Send.
  const handlePreview = useCallback(() => setPreviewOverlay(true), []);

  // Selection alone (arrow keys) never opens the phone inspector; a click,
  // tap or Enter does (`activate`).
  const select = useCallback((id: string) => {
    setSelectedId(id);
    setThemeOpen(false);
  }, []);

  const activate = useCallback(
    (id: string) => {
      setSelectedId(id);
      setThemeOpen(false);
      if (isMobile) setMobileInspector(true);
    },
    [isMobile],
  );

  const selectAndFocus = useCallback(
    (id: string) => {
      activate(id);
      setFocusToken((n) => n + 1);
    },
    [activate],
  );

  // "Back to outline" on a phone puts focus back on the row it left from.
  const returnFocusTo = useRef<string | null>(null);
  const closeMobileInspector = useCallback(() => {
    returnFocusTo.current = selectedId;
    setMobileInspector(false);
    setThemeOpen(false);
  }, [selectedId]);
  useEffect(() => {
    if (mobileInspector || !returnFocusTo.current) return;
    const id = returnFocusTo.current;
    returnFocusTo.current = null;
    mainRef.current
      ?.querySelector<HTMLElement>(`[data-outline-id="${CSS.escape(id)}"]`)
      ?.focus();
  }, [mobileInspector]);

  const openTheme = useCallback(() => {
    setPreviewOverlay(false);
    setThemeOpen(true);
    if (isMobile) setMobileInspector(true);
  }, [isMobile]);

  const handleAddAfter = useCallback(
    (question: FormQuestion) => {
      if (!store) return;
      selectAndFocus(store.addQuestion(question.type, question.id));
    },
    [store, selectAndFocus],
  );

  // A new question repeats the selected question's type, else the last
  // question's: forms tend to run in stretches of one kind.
  const handleAddQuestion = useCallback(() => {
    if (!store || !definition) return;
    const after = selectedId && selectedId !== FORM_ROW_ID ? selectedId : null;
    const questions = definition.items.filter((i): i is FormQuestion => i.kind === "question");
    const model = questions.find((q) => q.id === selectedId) ?? questions[questions.length - 1];
    selectAndFocus(store.addQuestion(model?.type ?? "choice", after));
  }, [store, definition, selectedId, selectAndFocus]);

  const handleAddSection = useCallback(() => {
    if (!store) return;
    const after = selectedId && selectedId !== FORM_ROW_ID ? selectedId : null;
    selectAndFocus(store.addSection(after));
  }, [store, selectedId, selectAndFocus]);

  const handleDelete = useCallback(
    (id: string) => {
      if (!store || !definition) return;
      const index = definition.items.findIndex((i) => i.id === id);
      if (index === -1) return;
      const neighbor = definition.items[index + 1] ?? definition.items[index - 1];
      const removed = store.removeItem(id);
      setSelectedId(neighbor ? neighbor.id : FORM_ROW_ID);
      if (!removed) return;
      // Undo restores this item from its snapshot. `store.undo()` would
      // revert whatever this author changed last, not necessarily the delete.
      toast(msg.outline.deleted, {
        action: {
          label: msg.outline.undo,
          onClick: () => {
            store.restoreItem(removed.item, removed.index);
            setSelectedId(id);
          },
        },
      });
    },
    [store, definition, msg],
  );

  const handleDuplicate = useCallback(
    (id: string) => {
      if (!store) return;
      const copy = store.duplicateItem(id);
      if (copy) selectAndFocus(copy);
    },
    [store, selectAndFocus],
  );

  const handleMove = useCallback(
    (id: string, toIndex: number) => store?.moveItem(id, toIndex),
    [store],
  );

  // The outline's branch warning: end a section that falls through to a
  // branch target by submitting there instead.
  const handleEndSection = useCallback(
    (id: string) => store?.updateSection(id, { next: { kind: "submit" } }),
    [store],
  );

  // Or let it run on into the target on purpose, made explicit.
  const handleContinueSection = useCallback(
    (id: string, intoId: string) =>
      store?.updateSection(id, { next: { kind: "section", sectionId: intoId } }),
    [store],
  );

  // Its backward-target warning: point the option somewhere a respondent
  // has not been yet (a later section or Submit).
  const handleSetOptionTarget = useCallback(
    (questionId: string, optionId: string, target: SectionTarget) =>
      store?.setOptionGoTo(questionId, optionId, target),
    [store],
  );

  const handleCollapsedChange = useCallback((value: boolean) => {
    setCollapsed(value);
    writeCollapsed(value);
  }, []);

  // Builder shortcuts. Every field is bound to the Yorkie root, so undo is
  // Yorkie's (the browser's own input undo would fight the CRDT).
  useEffect(() => {
    if (tab === "responses" || !store) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (!isModPressed(event) || event.altKey || isImeKeyEvent(event)) return;
      // Only the builder's own surface: the title rename, the chat composer
      // and the sidebar keep their native shortcuts.
      const target = event.target as Node | null;
      if (target !== document.body && !mainRef.current?.contains(target)) return;
      const isY = keyMatches(event, "y");
      if (keyMatches(event, "z") || isY) {
        event.preventDefault();
        if (isY || event.shiftKey) store.redo();
        else store.undo();
        return;
      }
      if (keyMatches(event, "d") && tab === "questions" && !event.shiftKey) {
        event.preventDefault();
        if (selectedId && selectedId !== FORM_ROW_ID) {
          handleDuplicate(selectedId);
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [tab, store, selectedId, handleDuplicate]);

  // Mod+/ (or ? outside a text field) opens the shortcut sheet, on any tab.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!isShortcutSheetKey(event)) return;
      event.preventDefault();
      setShortcutsOpen(true);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const ready = !!doc && !!definition && !!store && !docLoading;
  // The header's Publish and the Responses tab's empty state share it.
  // Branching warnings get a Review / Publish anyway prompt first.
  const publish = () => {
    if (branchWarnings > 0) setBranchConfirmOpen(true);
    else publishMutation.mutate();
  };
  // Review: back to Questions, on the first item that carries a warning.
  const reviewBranchWarnings = () => {
    setTab("questions");
    const id = definition ? firstBranchWarningId(definition) : null;
    if (id) activate(id);
  };
  const publishState: PublishState = !publication
    ? "unpublished"
    : draft
      ? "changes"
      : "published";
  const sendInfo: SendFormInfo | null = publication
    ? {
        respondUrl: formRespondUrl(publication.publicId),
        title: definition?.title || documentData?.title || "",
        audience: publication.audience,
        accepting: publication.accepting,
        sheetTitle: status?.link?.sheetTitle ?? null,
        sheetHref: status?.link ? `/s/${encodeURIComponent(status.link.sheetId)}` : null,
      }
    : null;
  const responseCount = status ? status.counts.applied + status.counts.pending : undefined;
  // The preview follows the selected item, a section as well as a question;
  // the form row selects nothing in it.
  const previewActiveId =
    definition && selectedId && definition.items.some((i) => i.id === selectedId)
      ? selectedId
      : null;
  // Only a published form is asked about its sheet: the first publish links
  // one itself, so this shows only when that failed or the link was lost.
  const linkBanner =
    status && status.publication && !status.link ? (
      <UnlinkedBanner
        linking={linkMutation.isPending}
        onLinkNew={() => linkMutation.mutate(undefined)}
        onChoose={() => setTab("settings")}
      />
    ) : null;

  let body: ReactNode;
  if (docError) {
    body = <p className="m-auto text-sm text-muted-foreground">{msg.loadFailed}</p>;
  } else if (!ready) {
    body = <Loader />;
  } else if (tab === "responses") {
    body = workspaceId ? (
      <ChunkBoundary fallback={<Loader />}>
        <FormResponsesTab
          workspaceId={workspaceId}
          documentId={documentId}
          definition={definition}
          onPublish={publishMutation.isPending ? undefined : publish}
        />
      </ChunkBoundary>
    ) : (
      <Loader />
    );
  } else if (tab === "settings") {
    body = (
      <FormSettingsTab
        definition={definition}
        store={store}
        status={status}
        workspaceId={workspaceId}
        documentId={documentId}
        linking={linkMutation.isPending}
        onLink={(sheetId) => linkMutation.mutate(sheetId)}
        onCopyLink={() => publication && void copyLink(publication.publicId)}
      />
    );
  } else if (isMobile) {
    body = mobileInspector ? (
      <div className="flex min-h-0 flex-1 flex-col">
        <div className="flex h-12 shrink-0 items-center border-b px-2">
          <Button variant="ghost" size="sm" onClick={closeMobileInspector}>
            <IconChevronLeft aria-hidden />
            {msg.inspector.back}
          </Button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto">
          {themeOpen ? (
            <FormThemePanel theme={definition.theme} store={store} workspaceId={workspaceId} />
          ) : (
          <FormInspector
            definition={definition}
            selectedId={selectedId}
            store={store}
            onAddAfter={handleAddAfter}
            onDuplicate={handleDuplicate}
            onDelete={(id) => {
              handleDelete(id);
              closeMobileInspector();
            }}
            focusToken={focusToken}
            banner={linkBanner}
          />
          )}
        </div>
      </div>
    ) : (
      <OutlineWithPeers
        definition={definition}
        selectedId={selectedId}
        onSelect={select}
        onActivate={activate}
        onAddAfter={handleAddAfter}
        onAddQuestion={handleAddQuestion}
        onAddSection={handleAddSection}
        onDelete={handleDelete}
        onMove={handleMove}
        onEndSection={handleEndSection}
        onContinueSection={handleContinueSection}
        onSetOptionTarget={handleSetOptionTarget}
        collapsed={false}
        onCollapsedChange={handleCollapsedChange}
        fullWidth
      />
    );
  } else {
    body = (
      <div className="flex min-h-0 flex-1">
        <OutlineWithPeers
          definition={definition}
          selectedId={selectedId}
          onSelect={select}
          onAddAfter={handleAddAfter}
          onAddQuestion={handleAddQuestion}
          onAddSection={handleAddSection}
          onDelete={handleDelete}
          onMove={handleMove}
          onEndSection={handleEndSection}
          onContinueSection={handleContinueSection}
          onSetOptionTarget={handleSetOptionTarget}
          collapsed={collapsed}
          onCollapsedChange={handleCollapsedChange}
        />
        <div className="min-h-0 min-w-0 flex-1 overflow-y-auto">
          {themeOpen ? (
            <FormThemePanel
              theme={definition.theme}
              store={store}
              workspaceId={workspaceId}
              onClose={() => setThemeOpen(false)}
            />
          ) : (
            <FormInspector
              definition={definition}
              selectedId={selectedId}
              store={store}
              onAddAfter={handleAddAfter}
              onDuplicate={handleDuplicate}
              onDelete={handleDelete}
              focusToken={focusToken}
              banner={linkBanner}
            />
          )}
        </div>
        {previewDocked && (
          <FormPreview
            definition={definition}
            activeQuestionId={previewActiveId}
            device={device}
            onDeviceChange={setDevice}
            workspaceName={currentWorkspace?.name}
            themeOpen={themeOpen}
            onThemeToggle={() => setThemeOpen((open) => !open)}
            className="w-[420px] shrink-0 border-l"
          />
        )}
      </div>
    );
  }

  return (
    <ChatPanelProvider
      workspaceId={workspaceId}
      open={chatOpen}
      onOpenChange={setChatOpen}
      available
    >
      <SidebarProvider keyboardShortcut>
        <AppSidebar
          variant="inset"
          items={items}
          workspaces={workspaces}
          currentWorkspace={currentWorkspace}
          onWorkspaceChange={(slug) => navigate(workspaceHomePath(slug))}
        />
        <SidebarInset>
          <SiteHeader
            title={documentData?.title ?? msg.loading}
            backTo={documentsPath}
            editable
            syncStatus
            onRename={handleRename}
            actions={{
              primary: (
                <FormHeaderActions
                  publishState={publishState}
                  publishing={publishMutation.isPending}
                  canPublish={!!workspaceId && ready}
                  onPublish={publish}
                  onPreview={handlePreview}
                  sendInfo={sendInfo}
                  sendOpen={sendOpen && !!sendInfo}
                  onSendOpenChange={setSendOpen}
                  onCopyLink={() => publication && void copyLink(publication.publicId)}
                  onReopen={workspaceId ? () => reopenMutation.mutate() : undefined}
                  reopening={reopenMutation.isPending}
                  onChangeAudience={() => {
                    setSendOpen(false);
                    setTab("settings");
                  }}
                  changesSummary={changes?.summary}
                  changesCount={changes?.count}
                  onShortcuts={isMobile ? undefined : () => setShortcutsOpen(true)}
                  onDiscard={
                    draft && ready && !discardMutation.isPending
                      ? () => setDiscardOpen(true)
                      : undefined
                  }
                  onAddEditors={isMobile ? () => addEditors.current?.open() : undefined}
                  onTheme={tab === "questions" && !previewDocked ? openTheme : undefined}
                />
              ),
              history: (
                <HeaderPanelToggle
                  icon={IconHistory}
                  panel="history"
                  pressed={historyOpen}
                  onPressedChange={setHistoryOpen}
                />
              ),
              chat: <ChatPanelToggle workspaceId={workspaceId} documentId={documentId} />,
              share: <AddEditors documentId={documentId} handle={addEditors} />,
              presence: <UserPresence />,
            }}
          />
          <FormTabs idPrefix={tabIdPrefix} tab={tab} onTabChange={setTab} responseCount={responseCount} />
          <div className="flex min-h-0 flex-1 overflow-hidden">
            {/* A div: SidebarInset is already the page's main landmark. */}
            <div
              ref={mainRef}
              key={historyResetToken}
              id={`${tabIdPrefix}-panel`}
              role="tabpanel"
              aria-labelledby={`${tabIdPrefix}-${tab}`}
              className={cn("flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden", tab !== "questions" && "overflow-y-auto")}
            >
              {body}
            </div>
            {historyOpen && currentUser && (
              <HistoryPanel
                userId={currentUser.id}
                onClose={() => setHistoryOpen(false)}
                onRestored={handleHistoryRestored}
                refreshKey={historyResetToken}
              />
            )}
            {chatOpen && workspaceId && (
              <LazyChatPanel workspaceId={workspaceId} documentId={documentId} />
            )}
          </div>
          <FormShortcutsHelp open={shortcutsOpen} onOpenChange={setShortcutsOpen} />
          <DiscardChangesDialog
            open={discardOpen}
            onOpenChange={setDiscardOpen}
            onConfirm={() => discardMutation.mutate()}
          />
          <BranchWarningsDialog
            open={branchConfirmOpen}
            count={branchWarnings}
            onOpenChange={setBranchConfirmOpen}
            onReview={reviewBranchWarnings}
            onPublish={() => publishMutation.mutate()}
          />
          {ready && (
            <Sheet open={previewOverlay} onOpenChange={setPreviewOverlay}>
              <SheetContent side="right" className="w-full gap-0 p-0 sm:max-w-[460px]">
                <SheetTitle className="sr-only">{msg.preview.label}</SheetTitle>
                <FormPreview
                  definition={definition}
                  activeQuestionId={previewActiveId}
                  device={isMobile ? "phone" : device}
                  onDeviceChange={setDevice}
                  workspaceName={currentWorkspace?.name}
                  onThemeToggle={openTheme}
                  headerInset
                  className="min-h-0 flex-1"
                />
              </SheetContent>
            </Sheet>
          )}
        </SidebarInset>
      </SidebarProvider>
    </ChatPanelProvider>
  );
}

/**
 * The first item the outline flags with a branching warning, in outline
 * order: a section whose own target loops back, is deleted or runs on into
 * a sibling target, else the question whose option does. Null when nothing
 * is flagged.
 */
function firstBranchWarningId(definition: FormDefinition): string | null {
  const page = buildOutline(definition).find(pageHasLint);
  if (!page) return null;
  const sectionLint = page.next?.kind === "missing" || !!page.fallsInto || page.revisit;
  if (sectionLint && page.section) return page.section.id;
  const question = page.questions.find((q) =>
    q.branches.some((b) => b.revisit || b.target.kind === "missing"),
  );
  return question?.question.id ?? page.section?.id ?? null;
}

function FormTabs({
  idPrefix,
  tab,
  onTabChange,
  responseCount,
}: {
  idPrefix: string;
  tab: FormTab;
  onTabChange: (tab: FormTab) => void;
  responseCount?: number;
}) {
  const t = formsMessages().tabs;
  const tabs: Array<[FormTab, string]> = [
    ["questions", t.questions],
    ["responses", t.responses],
    ["settings", t.settings],
  ];
  return (
    <div
      role="tablist"
      aria-label={t.label}
      className="flex h-10 shrink-0 items-stretch justify-center gap-6 border-b"
      onKeyDown={(event) => {
        if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") return;
        const index = tabs.findIndex(([id]) => id === tab);
        const next = tabs[(index + (event.key === "ArrowRight" ? 1 : tabs.length - 1)) % tabs.length][0];
        onTabChange(next);
        event.currentTarget.querySelector<HTMLElement>(`[data-tab="${next}"]`)?.focus();
      }}
    >
      {tabs.map(([id, label]) => (
        <button
          key={id}
          type="button"
          role="tab"
          id={`${idPrefix}-${id}`}
          aria-controls={`${idPrefix}-panel`}
          data-tab={id}
          aria-selected={tab === id}
          tabIndex={tab === id ? 0 : -1}
          onClick={() => onTabChange(id)}
          className={cn(
            "-mb-px flex items-center gap-1.5 border-b-2 px-1 text-sm font-medium outline-none focus-visible:ring-[3px] focus-visible:ring-inset focus-visible:ring-ring/50 pointer-coarse:min-h-11",
            tab === id
              ? "border-ring text-foreground"
              : "border-transparent text-muted-foreground hover:text-foreground",
          )}
        >
          {label}
          {id === "responses" && responseCount !== undefined && (
            <span className="rounded-sm bg-muted px-1.5 text-xs leading-4 text-foreground tabular-nums">
              {responseCount}
            </span>
          )}
        </button>
      ))}
    </div>
  );
}

function UnlinkedBanner({
  linking,
  onLinkNew,
  onChoose,
}: {
  linking: boolean;
  onLinkNew: () => void;
  onChoose: () => void;
}) {
  const t = formsMessages().inspector;
  return (
    <div role="status" className="mb-8 flex flex-col gap-3 rounded-lg border bg-muted/50 p-4">
      <div className="flex flex-col gap-1">
        <span className="text-sm font-medium">{t.unlinkedTitle}</span>
        <span className="text-xs text-muted-foreground">{t.unlinkedBody}</span>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" size="sm" disabled={linking} onClick={onLinkNew}>
          {linking ? formsMessages().settings.linking : t.linkNewSheet}
        </Button>
        <Button variant="ghost" size="sm" onClick={onChoose}>
          {t.chooseSheet}
        </Button>
      </div>
    </div>
  );
}

/**
 * The form builder route (`/q/:id`): a Yorkie `form-<id>` document provider
 * around the builder layout.
 */
export function FormDetail() {
  const { id } = useParams();
  const { data: currentUser, isLoading } = useQuery({
    queryKey: ["me"],
    queryFn: fetchMe,
    retry: false,
    staleTime: 5 * 60 * 1000,
  });

  if (isLoading) return <Loader />;
  if (!currentUser) return <Navigate to="/login" replace />;
  if (!currentUser.username || !currentUser.email) return <Loader />;

  return (
    <CollabDocumentProvider
      docKey={`form-${id}`}
      initialRoot={initialFormRoot()}
      initialPresence={{
        username: currentUser.username,
        email: currentUser.email,
        photo: currentUser.photo || "",
        color: formUserColor(currentUser.username),
        selectedItemId: null,
      }}
      enableDevtools={import.meta.env.DEV}
    >
      <FormLayout documentId={id!} />
    </CollabDocumentProvider>
  );
}

export default FormDetail;
