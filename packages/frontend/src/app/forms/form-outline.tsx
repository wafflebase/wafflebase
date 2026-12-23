import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type FocusEvent,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import {
  DndContext,
  MouseSensor,
  TouchSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import {
  SortableContext,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { restrictToVerticalAxis } from "@dnd-kit/modifiers";
import { CSS as DndCSS } from "@dnd-kit/utilities";
import {
  IconAlertTriangle,
  IconChevronDown,
  IconForms,
  IconLayoutSidebarLeftCollapse,
  IconLayoutSidebarLeftExpand,
  IconPlus,
  IconSeparatorHorizontal,
} from "@tabler/icons-react";
import type {
  FormDefinition,
  FormQuestion,
  FormSection,
  SectionTarget,
} from "@wafflebase/core/forms";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { QuestionTypeGlyph } from "./form-glyphs";
import {
  branchIssues,
  buildOutline,
  pageHasLint,
  type BranchIssue,
  type OutlineBranch,
  type OutlineRevisit,
  type OutlineQuestion,
  type OutlineSection,
  type ResolvedTarget,
} from "./form-outline-model";
import { formsMessages } from "./messages";

/** The outline row that selects the form's own title and description. */
/**
 * dnd-kit's MouseSensor rejects only the right button; a middle-button
 * press must not lift a row either, so only the primary button drags.
 */
class PrimaryMouseSensor extends MouseSensor {
  static activators: typeof MouseSensor.activators = [
    {
      eventName: "onMouseDown",
      handler: (event, options) =>
        event.nativeEvent.button === 0 &&
        MouseSensor.activators[0].handler(event, options),
    },
  ];
}

export const FORM_ROW_ID = "__form__";

export type OutlinePeer = { clientID: string; name: string; color: string };

type FormOutlineProps = {
  definition: FormDefinition;
  selectedId: string | null;
  /** Selection only (arrow keys, Home/End). */
  onSelect: (id: string) => void;
  /** Click, tap or Enter on a row: on a phone this opens the inspector. */
  onActivate?: (id: string) => void;
  /** Enter on a question: add the next question of its type after it. */
  onAddAfter: (question: FormQuestion) => void;
  onAddQuestion: () => void;
  onAddSection: () => void;
  onDelete: (id: string) => void;
  onMove: (id: string, toIndex: number) => void;
  collapsed: boolean;
  onCollapsedChange: (collapsed: boolean) => void;
  /** Peers keyed by the item they have selected. */
  peers?: ReadonlyMap<string, OutlinePeer[]>;
  /**
   * "End here (Submit)" on a section that falls through into a sibling
   * branch target. Without it, the warning selects the section, whose
   * inspector carries the same action.
   */
  onEndSection?: (sectionId: string) => void;
  /**
   * "Continue to Section n" on the same warning: the run-on is intended, so
   * write it as the section's explicit "after" target (which silences the
   * lint). Without it, only "End here" shows; the inspector has both.
   */
  onContinueSection?: (sectionId: string, intoSectionId: string) => void;
  /**
   * "Submit instead" / "Go to Section n" on an option that goes back to an
   * answered section. Without it, that warning only selects the question,
   * whose inspector carries the same fixes. (A section's own path back uses
   * `onEndSection` / `onContinueSection`.)
   */
  onSetOptionTarget?: (questionId: string, optionId: string, target: SectionTarget) => void;
  /** Phone: the outline fills the screen and tapping opens the inspector. */
  fullWidth?: boolean;
  readOnly?: boolean;
};

const ROW =
  "group/row flex w-full min-w-0 items-center gap-2 rounded-md text-left text-sm outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 pointer-coarse:min-h-11";
const ROW_IDLE = "text-foreground/85 hover:bg-muted";
const ROW_SELECTED = "bg-selected text-selected-foreground font-medium";

/** What a branch target means, in words, for tooltips and row labels. */
function targetText(target: ResolvedTarget, implicit: boolean): string {
  const t = formsMessages().outline;
  if (target.kind === "missing") return t.branchMissing;
  if (target.kind === "submit") return implicit ? t.branchImplicitSubmit : t.branchSubmit;
  if (target.kind === "section") {
    const title = target.title.trim() || t.untitledSection;
    return implicit ? t.branchImplicit(target.number, title) : t.branchTo(target.number, title);
  }
  return "";
}

/**
 * A row's branch target. The badge says little (`→ 3`, Submit), so its
 * meaning, with the section's name, shows in a tooltip on hover and while
 * the owning row has keyboard focus; the row's accessible name carries the
 * same words.
 */
function BranchBadge({
  target,
  implicit = false,
  rowFocused = false,
  warning,
}: {
  target: ResolvedTarget;
  implicit?: boolean;
  rowFocused?: boolean;
  /** A lint about this path (a fall-through); replaces the tooltip text. */
  warning?: string;
}) {
  const t = formsMessages().outline;
  const [hovered, setHovered] = useState(false);
  const text = warning ?? targetText(target, implicit);
  let badge: ReactNode;
  if (warning && target.kind === "section") {
    badge = (
      <span className="ml-auto inline-flex shrink-0 items-center gap-1 rounded-sm border border-warning/60 bg-background px-1.5 py-px text-xs text-foreground tabular-nums">
        <IconAlertTriangle size={12} className="text-warning" aria-hidden />
        {`→ ${target.number}`}
      </span>
    );
  } else if (target.kind === "missing") {
    badge = (
      <span className="ml-auto inline-flex shrink-0 items-center gap-1 rounded-sm border border-warning/60 bg-background px-1.5 py-px text-xs text-foreground">
        <IconAlertTriangle size={12} className="text-warning" aria-hidden />
      </span>
    );
  } else {
    const label =
      target.kind === "submit" ? t.submitBadge : target.kind === "section" ? `→ ${target.number}` : null;
    if (!label) return null;
    badge = (
      <span
        className={cn(
          "ml-auto shrink-0 rounded-sm border px-1.5 py-px text-xs text-muted-foreground tabular-nums",
          // An implicit target is where the option goes anyway: quieter than a
          // branch the author set.
          implicit ? "border-transparent" : "bg-background",
        )}
      >
        {label}
      </span>
    );
  }
  return (
    <Tooltip open={hovered || rowFocused} onOpenChange={setHovered}>
      <TooltipTrigger asChild>{badge}</TooltipTrigger>
      <TooltipContent side="right">{text}</TooltipContent>
    </Tooltip>
  );
}

function PeerDots({ peers }: { peers?: OutlinePeer[] }) {
  if (!peers || peers.length === 0) return null;
  const t = formsMessages().outline;
  return (
    <span className="ml-1 flex shrink-0 -space-x-1" aria-hidden>
      {peers.slice(0, 3).map((peer) => (
        <span
          key={peer.clientID}
          className="size-2.5 rounded-full ring-2 ring-sidebar"
          style={{ backgroundColor: peer.color }}
          title={t.editing(peer.name)}
        />
      ))}
    </span>
  );
}

/** Peers named for a row's accessible label. */
function peersText(peers?: OutlinePeer[]): string[] {
  const t = formsMessages().outline;
  return (peers ?? []).filter((p) => p.name).map((p) => t.editing(p.name));
}

function SortableRow({
  id,
  disabled,
  children,
}: {
  id: string;
  disabled?: boolean;
  children: ReactNode;
}) {
  const { setNodeRef, transform, transition, isDragging, attributes, listeners } =
    useSortable({ id, disabled });
  // The row itself is the drag handle, but keeps its own role and tab order:
  // dnd-kit's attributes would turn the wrapper into a second "button" inside
  // the listbox, and its keyboard sensor would steal Enter, which adds a
  // question here. Alt+Up/Down is the keyboard move.
  void attributes;
  return (
    <div
      ref={setNodeRef}
      style={{ transform: DndCSS.Translate.toString(transform), transition }}
      className={cn("relative", isDragging && "z-10 opacity-80")}
      {...listeners}
    >
      {children}
    </div>
  );
}

export function FormOutline({
  definition,
  selectedId,
  onSelect,
  onActivate,
  onAddAfter,
  onAddQuestion,
  onAddSection,
  onDelete,
  onMove,
  collapsed,
  onCollapsedChange,
  peers,
  onEndSection,
  onContinueSection,
  onSetOptionTarget,
  fullWidth = false,
  readOnly = false,
}: FormOutlineProps) {
  const t = formsMessages().outline;
  const types = formsMessages().types;
  const outline = useMemo(() => buildOutline(definition), [definition]);
  const order = useMemo(
    () => [FORM_ROW_ID, ...definition.items.map((i) => i.id)],
    [definition.items],
  );
  const listRef = useRef<HTMLDivElement>(null);
  const hasSections = definition.items.some((i) => i.kind === "section");
  // The row with keyboard focus: its branch badges show their tooltips, which
  // otherwise need a hover.
  const [keyboardFocusId, setKeyboardFocusId] = useState<string | null>(null);

  // The whole row is the handle, so on touch a swipe across it must stay a
  // scroll: a PointerSensor would also claim the finger and lift the row on
  // its first 4px. Touch lifts on a press-and-hold instead; the row lifts
  // before the system's own long-press (500ms) would.
  const sensors = useSensors(
    useSensor(PrimaryMouseSensor, { activationConstraint: { distance: 4 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 250, tolerance: 8 } }),
  );

  // Keyboard selection moves focus with it, but only while focus is already
  // in the outline: a peer's edit or a click in the inspector must not pull
  // the caret here.
  useEffect(() => {
    const list = listRef.current;
    if (!list || !selectedId || !list.contains(document.activeElement)) return;
    const row = list.querySelector<HTMLElement>(`[data-outline-id="${CSS.escape(selectedId)}"]`);
    if (row && row !== document.activeElement) row.focus();
  }, [selectedId]);

  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    const to = definition.items.findIndex((i) => i.id === over.id);
    if (to !== -1) onMove(String(active.id), to);
  };

  const handleRowKeyDown = (event: KeyboardEvent<HTMLElement>, id: string) => {
    const index = order.indexOf(id);
    const item = definition.items.find((i) => i.id === id);
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const delta = event.key === "ArrowDown" ? 1 : -1;
      if (event.altKey) {
        if (!item || readOnly) return;
        const itemIndex = definition.items.indexOf(item);
        onMove(id, Math.max(0, Math.min(definition.items.length - 1, itemIndex + delta)));
        return;
      }
      const next = order[Math.max(0, Math.min(order.length - 1, index + delta))];
      if (next) onSelect(next);
      return;
    }
    if (event.key === "Home" || event.key === "End") {
      event.preventDefault();
      onSelect(event.key === "Home" ? order[0] : order[order.length - 1]);
      return;
    }
    if (readOnly || !item) return;
    if (event.key === "Enter" && item.kind === "question") {
      event.preventDefault();
      onAddAfter(item);
      return;
    }
    if (event.key === "Delete" || event.key === "Backspace") {
      event.preventDefault();
      onDelete(id);
    }
  };

  const rowProps: RowPropsFn = (id, label) => ({
    "data-outline-id": id,
    role: "option",
    "aria-selected": selectedId === id,
    "aria-label": label,
    tabIndex: selectedId === id || (selectedId === null && id === FORM_ROW_ID) ? 0 : -1,
    onClick: () => {
      onSelect(id);
      onActivate?.(id);
    },
    onKeyDown: (event: KeyboardEvent<HTMLElement>) => handleRowKeyDown(event, id),
    onFocus: (event: FocusEvent<HTMLElement>) => {
      if (focusVisible(event.currentTarget)) setKeyboardFocusId(id);
    },
    onBlur: () => setKeyboardFocusId((current) => (current === id ? null : current)),
  });

  const formTitle = definition.title.trim() || t.untitledForm;
  const issues = branchIssues(outline);
  const lintCount = issues.length;
  const selectAndOpen = (id: string) => {
    onSelect(id);
    onActivate?.(id);
  };

  if (collapsed && !fullWidth) {
    return (
      <nav
        aria-label={t.label}
        className="flex w-12 shrink-0 flex-col items-center gap-1 border-r bg-sidebar py-2"
      >
        <RailButton label={t.expand} onClick={() => onCollapsedChange(false)}>
          <IconLayoutSidebarLeftExpand size={16} aria-hidden />
        </RailButton>
        {/* The rail has no room for badges or warnings: this opens the
            outline (for the session, where the preview folds it) to show
            them. */}
        {lintCount > 0 && (
          <RailButton label={t.lints(lintCount)} onClick={() => onCollapsedChange(false)}>
            <IconAlertTriangle size={16} className="text-warning" aria-hidden />
          </RailButton>
        )}
        <div
          ref={listRef}
          role="listbox"
          aria-label={t.label}
          className="flex min-h-0 flex-1 flex-col items-center gap-0.5 overflow-y-auto py-1"
        >
          {outline.map((section) => (
            <RailSection
              key={section.section?.id ?? "first"}
              section={section}
              selectedId={selectedId}
              rowProps={rowProps}
              untitled={t.untitledQuestion}
              typeNames={types}
            />
          ))}
        </div>
        {!readOnly && (
          <>
            <RailButton label={t.addQuestionLabel} onClick={onAddQuestion}>
              <IconPlus size={16} aria-hidden />
            </RailButton>
            <RailButton label={t.addSectionLabel} onClick={onAddSection}>
              <IconSeparatorHorizontal size={16} aria-hidden />
            </RailButton>
          </>
        )}
      </nav>
    );
  }

  return (
    <nav
      aria-label={t.label}
      className={cn(
        "flex shrink-0 flex-col bg-sidebar",
        fullWidth ? "min-h-0 flex-1" : "w-[280px] border-r",
      )}
    >
      {!fullWidth && (
        <div className="flex h-10 shrink-0 items-center justify-between pr-1 pl-4">
          <span className="text-xs font-medium text-muted-foreground">{t.label}</span>
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                className="size-8 shrink-0 text-muted-foreground"
                aria-label={t.collapse}
                onClick={() => onCollapsedChange(true)}
              >
                <IconLayoutSidebarLeftCollapse size={16} aria-hidden />
              </Button>
            </TooltipTrigger>
            <TooltipContent>{t.collapse}</TooltipContent>
          </Tooltip>
        </div>
      )}
      <div
        ref={listRef}
        role="listbox"
        aria-label={t.label}
        className={cn("flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto px-2 pb-3", fullWidth && "pt-3")}
      >
        <button
          type="button"
          {...rowProps(FORM_ROW_ID, [t.formRow, ...peersText(peers?.get(FORM_ROW_ID))].join(", "))}
          className={cn(ROW, "h-8 px-2", selectedId === FORM_ROW_ID ? ROW_SELECTED : ROW_IDLE)}
        >
          <IconForms size={16} className="shrink-0 opacity-70" aria-hidden />
          <span className="truncate font-medium">{formTitle}</span>
          <PeerDots peers={peers?.get(FORM_ROW_ID)} />
        </button>
        <DndContext
          sensors={sensors}
          collisionDetection={closestCenter}
          modifiers={[restrictToVerticalAxis]}
          onDragEnd={handleDragEnd}
        >
          <SortableContext items={definition.items.map((i) => i.id)} strategy={verticalListSortingStrategy}>
            {outline.map((section) => (
              <div
                key={section.section?.id ?? "first"}
                role="group"
                aria-label={t.section(section.number)}
                className="mt-2 flex flex-col gap-0.5"
              >
                {section.section ? (
                  <SortableRow id={section.section.id} disabled={readOnly}>
                    <SectionRow
                      section={section.section}
                      outline={section}
                      selected={selectedId === section.section.id}
                      keyboardFocused={keyboardFocusId === section.section.id}
                      rowProps={rowProps}
                      peers={peers?.get(section.section.id)}
                    />
                  </SortableRow>
                ) : (
                  hasSections && (
                    <div
                      aria-hidden
                      className="flex h-7 items-center gap-2 px-2 text-sm font-semibold text-foreground"
                    >
                      <SectionNumber n={section.number} />
                      {t.section(section.number)}
                    </div>
                  )
                )}
                {section.questions.map((entry) => (
                  <SortableRow key={entry.question.id} id={entry.question.id} disabled={readOnly}>
                    <QuestionRow
                      entry={entry}
                      selected={selectedId === entry.question.id}
                      keyboardFocused={keyboardFocusId === entry.question.id}
                      rowProps={rowProps}
                      peers={peers?.get(entry.question.id)}
                      indent={hasSections}
                      typeName={types[entry.question.type]}
                    />
                  </SortableRow>
                ))}
              </div>
            ))}
          </SortableContext>
        </DndContext>
      </div>
      {/* Only the count is announced, not the panel's contents. */}
      <span role="status" className="sr-only">
        {issues.length > 0 ? t.issues(issues.length) : ""}
      </span>
      {issues.length > 0 && (
        <BranchIssuesPanel
          issues={issues}
          selectedId={selectedId}
          readOnly={readOnly}
          onOpen={selectAndOpen}
          onEndSection={onEndSection}
          onContinueSection={onContinueSection}
          onSetOptionTarget={onSetOptionTarget}
        />
      )}
      {!readOnly && (
        <div className="flex gap-1 border-t px-2 py-2">
          <Button
            variant="ghost"
            size="sm"
            className="flex-1 justify-start text-muted-foreground"
            onClick={onAddQuestion}
            aria-label={t.addQuestionLabel}
          >
            <IconPlus aria-hidden />
            {t.addQuestion}
          </Button>
          <Button
            variant="ghost"
            size="sm"
            className="flex-1 justify-start text-muted-foreground"
            onClick={onAddSection}
            aria-label={t.addSectionLabel}
          >
            <IconSeparatorHorizontal aria-hidden />
            {t.addSection}
          </Button>
        </div>
      )}
      {!readOnly && !fullWidth && (
        <p className="px-4 pb-2 text-xs text-muted-foreground">
          {t.moveHint} · {t.shortcutsHint}
        </p>
      )}
    </nav>
  );
}

const LINT_LINK =
  "rounded-sm text-left font-medium underline-offset-2 outline-none hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50";

/** A section's name for warnings: its title, else "Section n". */
function sectionName(title: string, n: number): string {
  return title.trim() || formsMessages().outline.section(n);
}

/** Where a path leaves from, in words: "Question · Option", or the section. */
function edgeFrom(
  page: OutlineSection,
  branch: { question: FormQuestion; label: string } | null,
): string {
  const t = formsMessages().outline;
  return branch
    ? `${branch.question.title.trim() || t.untitledQuestion} · ${branch.label || "—"}`
    : sectionName(page.section?.title ?? "", page.number);
}

/** The item whose inspector holds a path's settings. */
function edgeOwner(page: OutlineSection, branch: { question: FormQuestion } | null): string {
  return branch ? branch.question.id : page.section!.id;
}

/**
 * The fixes for a path back to an answered (or its own) section: end there,
 * or go on to the first later section not answered yet on that path. Shared
 * by the outline's warning panel and the inspector's cards.
 */
export function RevisitFixButtons({
  from,
  fix,
  onSubmit,
  onGoTo,
  compact = false,
}: {
  /** Where the path leaves from, for the buttons' accessible names. */
  from: string;
  fix: OutlineRevisit["fix"];
  onSubmit?: () => void;
  onGoTo?: (sectionId: string) => void;
  /** The outline's dense panel: smaller buttons, tighter gaps. */
  compact?: boolean;
}) {
  const t = formsMessages().outline;
  if (!onSubmit && !(fix && onGoTo)) return null;
  const size = compact ? "h-7 text-xs" : undefined;
  return (
    <div className={cn("flex flex-wrap", compact ? "mt-1 gap-1" : "gap-2")}>
      {onSubmit && (
        <Button
          variant="outline"
          size="sm"
          className={size}
          aria-label={t.submitInsteadLabel(from)}
          onClick={onSubmit}
        >
          {t.submitInstead}
        </Button>
      )}
      {fix && onGoTo && (
        <Button
          variant="outline"
          size="sm"
          className={size}
          aria-label={t.goToInsteadLabel(from, fix.number)}
          onClick={() => onGoTo(fix.sectionId)}
        >
          {t.goToInstead(fix.number)}
        </Button>
      )}
    </div>
  );
}

type IssueActions = {
  selectedId: string | null;
  readOnly: boolean;
  onOpen: (id: string) => void;
  onEndSection?: (sectionId: string) => void;
  onContinueSection?: (sectionId: string, intoSectionId: string) => void;
  onSetOptionTarget?: (questionId: string, optionId: string, target: SectionTarget) => void;
};

/**
 * Every branching problem behind one summary row ("2 branching issues"),
 * folded by default so a form with several never pushes the outline's own
 * rows away; open, the list scrolls within a capped height.
 */
function BranchIssuesPanel({ issues, ...actions }: { issues: BranchIssue[] } & IssueActions) {
  const t = formsMessages().outline;
  const [open, setOpen] = useState(false);
  const listId = useId();
  return (
    <div className="mx-2 mb-2 rounded-md border border-warning/60 bg-background text-xs text-foreground">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        onClick={() => setOpen((o) => !o)}
        className="flex w-full items-center gap-2 rounded-md p-2 text-left font-medium outline-none hover:bg-muted focus-visible:ring-[3px] focus-visible:ring-ring/50 pointer-coarse:min-h-11"
      >
        <IconAlertTriangle size={14} className="shrink-0 text-warning" aria-hidden />
        <span className="flex-1">{t.issues(issues.length)}</span>
        <IconChevronDown
          size={14}
          className={cn("shrink-0 text-muted-foreground transition-transform", open && "rotate-180")}
          aria-hidden
        />
      </button>
      {open && (
        <ul id={listId} className="flex max-h-56 flex-col gap-3 overflow-y-auto border-t p-2">
          {issues.map((issue, index) => (
            <li key={`${issue.kind}:${index}`} className="flex items-start gap-2">
              <IconAlertTriangle size={14} className="mt-px shrink-0 text-warning" aria-hidden />
              <div className="flex min-w-0 flex-1 flex-col items-start gap-1">
                <IssueBody issue={issue} {...actions} />
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function IssueBody({
  issue,
  selectedId,
  readOnly,
  onOpen,
  onEndSection,
  onContinueSection,
  onSetOptionTarget,
}: { issue: BranchIssue } & IssueActions) {
  const t = formsMessages().outline;
  // A path back's fixes, through whichever callback writes that target.
  const edgeFixes = (edge: OutlineRevisit) => {
    const from = edgeFrom(edge.page, edge.branch);
    let onSubmit: (() => void) | undefined;
    let onGoTo: ((id: string) => void) | undefined;
    if (edge.branch) {
      const { question, optionId } = edge.branch;
      if (onSetOptionTarget) {
        onSubmit = () => onSetOptionTarget(question.id, optionId, { kind: "submit" });
        onGoTo = (id) => onSetOptionTarget(question.id, optionId, { kind: "section", sectionId: id });
      }
    } else {
      const id = edge.page.section!.id;
      if (onEndSection) onSubmit = () => onEndSection(id);
      if (onContinueSection) onGoTo = (to) => onContinueSection(id, to);
    }
    return (
      <RevisitFixButtons key={edgeOwner(edge.page, edge.branch) + from} from={from} fix={edge.fix} onSubmit={onSubmit} onGoTo={onGoTo} compact />
    );
  };

  let owner: string;
  let text: string;
  let hint: string | null = null;
  let fixes: ReactNode = null;
  switch (issue.kind) {
    case "missing":
      owner = edgeOwner(issue.page, issue.branch);
      text = t.missingFrom(edgeFrom(issue.page, issue.branch));
      break;
    case "fallsInto": {
      const from = sectionName(issue.section.title, issue.number);
      const into = issue.into;
      owner = issue.section.id;
      text = t.fallsInto(from, sectionName(into.title, into.number));
      hint = t.fallsIntoHint;
      if (onEndSection || onContinueSection) {
        fixes = (
          <div className="mt-1 flex flex-wrap gap-1">
            {onEndSection && (
              <Button
                variant="outline"
                size="sm"
                className="h-7 text-xs"
                aria-label={t.endHereLabel(from)}
                onClick={() => onEndSection(issue.section.id)}
              >
                {t.endHere}
              </Button>
            )}
            {onContinueSection && (
              <Button
                variant="outline"
                size="sm"
                className="h-7 text-xs"
                aria-label={t.continueToLabel(from, sectionName(into.title, into.number))}
                onClick={() => onContinueSection(issue.section.id, into.sectionId)}
              >
                {t.continueTo(into.number)}
              </Button>
            )}
          </div>
        );
      }
      break;
    }
    case "revisit": {
      const { edge } = issue;
      const from = edgeFrom(edge.page, edge.branch);
      owner = edgeOwner(edge.page, edge.branch);
      text = edge.self
        ? t.revisitSelf(from)
        : t.revisitFrom(from, sectionName(edge.target.title, edge.target.number));
      hint = t.revisitHint;
      fixes = edgeFixes(edge);
      break;
    }
    case "loop": {
      const lead = issue.back[0] ?? issue.edges[0];
      owner = edgeOwner(lead.page, lead.branch);
      text = t.loop(sectionName(issue.a.title, issue.a.number), sectionName(issue.b.title, issue.b.number));
      hint = t.revisitHint;
      fixes = issue.back.map(edgeFixes);
      break;
    }
  }
  // Selected: the inspector shows the full card, so this is just the link
  // back to it.
  const brief = selectedId === owner;
  return (
    <>
      <button type="button" className={LINT_LINK} onClick={() => onOpen(owner)}>
        {text}
      </button>
      {!brief && hint && <span className="text-muted-foreground">{hint}</span>}
      {!brief && !readOnly && fixes}
    </>
  );
}

type RowProps = {
  "data-outline-id": string;
  role: "option";
  "aria-selected": boolean;
  "aria-label": string;
  tabIndex: number;
  onClick: () => void;
  onKeyDown: (event: KeyboardEvent<HTMLElement>) => void;
  onFocus: (event: FocusEvent<HTMLElement>) => void;
  onBlur: () => void;
};
type RowPropsFn = (id: string, label: string) => RowProps;

/** Whether focus arrived from the keyboard (`:focus-visible`), not a click. */
function focusVisible(el: HTMLElement): boolean {
  try {
    return el.matches(":focus-visible");
  } catch {
    // A runtime without the selector: treat every focus as visible.
    return true;
  }
}

function SectionNumber({ n }: { n: number }) {
  return (
    <span className="grid size-[18px] shrink-0 place-items-center rounded-sm border bg-background text-xs font-medium text-muted-foreground tabular-nums">
      {n}
    </span>
  );
}

function SectionRow({
  section,
  outline,
  selected,
  keyboardFocused,
  rowProps,
  peers,
}: {
  section: FormSection;
  outline: OutlineSection;
  selected: boolean;
  keyboardFocused: boolean;
  rowProps: RowPropsFn;
  peers?: OutlinePeer[];
}) {
  const t = formsMessages().outline;
  const title = section.title.trim() || t.untitledSection;
  const revisit =
    outline.revisit && outline.defaultTarget.kind === "section"
      ? t.revisit(outline.defaultTarget.title.trim() || t.section(outline.defaultTarget.number))
      : undefined;
  const warning = outline.fallsInto
    ? t.fallsInto(
        section.title.trim() || t.section(outline.number),
        outline.fallsInto.title.trim() || t.section(outline.fallsInto.number),
      )
    : revisit;
  return (
    <button
      type="button"
      {...rowProps(
        section.id,
        [
          `${t.section(outline.number)} ${title}`,
          ...(outline.next ? [(outline.revisit && revisit) || targetText(outline.next, false)] : []),
          ...(outline.implicitTarget ? [warning ?? targetText(outline.implicitTarget, true)] : []),
          ...peersText(peers),
        ]
          .filter(Boolean)
          .join(", "),
      )}
      className={cn(ROW, selected ? ROW_SELECTED : ROW_IDLE, "h-8 px-2 font-semibold", !selected && "text-foreground")}
    >
      <SectionNumber n={outline.number} />
      <span className="truncate">{title}</span>
      <PeerDots peers={peers} />
      {outline.next && (
        <BranchBadge
          target={outline.next}
          warning={outline.revisit ? revisit : undefined}
          rowFocused={keyboardFocused}
        />
      )}
      {outline.implicitTarget && (
        <BranchBadge
          target={outline.implicitTarget}
          implicit
          warning={warning}
          rowFocused={keyboardFocused}
        />
      )}
    </button>
  );
}

function QuestionRow({
  entry,
  selected,
  keyboardFocused,
  rowProps,
  peers,
  indent,
  typeName,
}: {
  entry: OutlineQuestion;
  selected: boolean;
  keyboardFocused: boolean;
  rowProps: RowPropsFn;
  peers?: OutlinePeer[];
  indent: boolean;
  typeName: string;
}) {
  const t = formsMessages().outline;
  const { question } = entry;
  const title = question.title.trim();
  return (
    <>
      <button
        type="button"
        {...rowProps(
          question.id,
          [
            `${typeName}: ${title || t.untitledQuestion}`,
            ...(question.required ? [t.a11yRequired] : []),
            ...entry.branches.map((b) =>
              t.a11yBranch(b.label || "—", branchWarning(b) ?? targetText(b.target, b.implicit)),
            ),
            ...peersText(peers),
          ].join(", "),
        )}
        className={cn(ROW, "h-8 pr-2", indent ? "pl-4" : "pl-2", selected ? ROW_SELECTED : ROW_IDLE)}
      >
        <QuestionTypeGlyph
          type={question.type}
          className={cn("shrink-0", selected ? "text-selected-foreground" : "text-muted-foreground")}
        />
        <span className={cn("truncate", !title && "text-muted-foreground")}>
          {title || t.untitledQuestion}
        </span>
        {question.required && (
          <span className="shrink-0 text-muted-foreground" aria-hidden>
            *
          </span>
        )}
        <PeerDots peers={peers} />
      </button>
      {entry.branches.map((branch) => (
        <BranchRow key={branch.optionId} branch={branch} indent={indent} rowFocused={keyboardFocused} />
      ))}
    </>
  );
}

/** The lint on a branch that goes back to an answered section, if any. */
function branchWarning(branch: OutlineBranch): string | undefined {
  if (!branch.revisit || branch.target.kind !== "section") return undefined;
  const t = formsMessages().outline;
  return t.revisit(branch.target.title.trim() || t.section(branch.target.number));
}

function BranchRow({
  branch,
  indent,
  rowFocused,
}: {
  branch: OutlineBranch;
  indent: boolean;
  rowFocused: boolean;
}) {
  return (
    <div
      aria-hidden
      className={cn(
        "flex h-6 min-w-0 items-center gap-2 pr-2 text-xs text-muted-foreground",
        indent ? "pl-10" : "pl-8",
      )}
    >
      <span className="truncate">{branch.label || "—"}</span>
      <BranchBadge
        target={branch.target}
        implicit={branch.implicit}
        warning={branchWarning(branch)}
        rowFocused={rowFocused}
      />
    </div>
  );
}

function RailButton({
  label,
  onClick,
  children,
}: {
  label: string;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          className="size-8 text-muted-foreground"
          aria-label={label}
          onClick={onClick}
        >
          {children}
        </Button>
      </TooltipTrigger>
      <TooltipContent side="right">{label}</TooltipContent>
    </Tooltip>
  );
}

function RailSection({
  section,
  selectedId,
  rowProps,
  untitled,
  typeNames,
}: {
  section: OutlineSection;
  selectedId: string | null;
  rowProps: RowPropsFn;
  untitled: string;
  typeNames: Record<FormQuestion["type"], string>;
}) {
  const t = formsMessages().outline;
  const lint = pageHasLint(section);
  return (
    <>
      {section.section && (
        <button
          type="button"
          {...rowProps(
            section.section.id,
            [t.section(section.number), ...(lint ? [t.a11yLint] : [])].join(", "),
          )}
          className={cn(
            "relative mt-1 grid size-8 place-items-center rounded-md text-xs font-semibold tabular-nums outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50",
            selectedId === section.section.id ? ROW_SELECTED : "text-muted-foreground hover:bg-muted",
          )}
          title={section.section.title || t.section(section.number)}
        >
          {section.number}
          {lint && (
            <span
              aria-hidden
              data-lint-dot
              className="absolute top-1 right-1 size-1.5 rounded-full bg-warning ring-2 ring-sidebar"
            />
          )}
        </button>
      )}
      {section.questions.map(({ question }) => (
        <button
          key={question.id}
          type="button"
          {...rowProps(question.id, `${typeNames[question.type]}: ${question.title || untitled}`)}
          className={cn(
            "grid size-8 place-items-center rounded-md outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50",
            selectedId === question.id ? ROW_SELECTED : "text-muted-foreground hover:bg-muted",
          )}
          title={question.title || untitled}
        >
          <QuestionTypeGlyph type={question.type} />
        </button>
      ))}
    </>
  );
}
