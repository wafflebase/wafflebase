import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import {
  DndContext,
  PointerSensor,
  KeyboardSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import {
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { restrictToVerticalAxis } from "@dnd-kit/modifiers";
import { CSS as DndCSS } from "@dnd-kit/utilities";
import {
  IconAlertTriangle,
  IconCopy,
  IconGripVertical,
  IconPlus,
  IconSquare,
  IconCircle,
  IconTrash,
  IconX,
} from "@tabler/icons-react";
import {
  BRANCHING_QUESTION_TYPES,
  OPTION_QUESTION_TYPES,
  formPages,
  questionBranches,
  type FormDefinition,
  type FormQuestion,
  type FormQuestionType,
  type FormSection,
  type FormValidation,
  type SectionTarget,
} from "@wafflebase/core/forms";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { LearnMoreLink, QuestionTypeGlyph } from "./form-glyphs";
import { FormDateTimeRangeEditor } from "./form-datetime-range-editor";
import {
  QUESTION_TYPE_ORDER,
  buildOutline,
  sectionNumbers,
  type SectionRef,
} from "./form-outline-model";
import type { FormStore } from "./form-store";
import { FORM_ROW_ID, RevisitFixButtons } from "./form-outline";
import { formsMessages } from "./messages";

type FormInspectorProps = {
  definition: FormDefinition;
  selectedId: string | null;
  store: FormStore;
  onAddAfter: (question: FormQuestion) => void;
  onDuplicate: (id: string) => void;
  onDelete: (id: string) => void;
  /** Bumped to move focus into the selected item's title. */
  focusToken: number;
  readOnly?: boolean;
  /** Shown above the fields (the unlinked-sheet banner). */
  banner?: ReactNode;
};

const LABEL = "mb-2 block text-xs font-medium text-muted-foreground";

/**
 * Encodes a section target as a Select value. Where the implicit target is
 * submit already (the last section), an explicit submit shows as that same
 * single entry.
 */
function targetValue(
  target: SectionTarget | undefined,
  known: ReadonlyMap<string, number>,
  implicitSubmit = false,
): string {
  if (!target || target.kind === "next") return "next";
  if (target.kind === "submit") return implicitSubmit ? "next" : "submit";
  return known.has(target.sectionId) ? `section:${target.sectionId}` : "missing";
}

function parseTarget(value: string): SectionTarget | null {
  if (value === "submit") return { kind: "submit" };
  if (value.startsWith("section:")) return { kind: "section", sectionId: value.slice(8) };
  return null;
}

export function FormInspector(props: FormInspectorProps) {
  const { definition, selectedId } = props;
  const item =
    selectedId && selectedId !== FORM_ROW_ID
      ? definition.items.find((i) => i.id === selectedId)
      : undefined;
  const rootRef = useRef<HTMLDivElement>(null);
  // A focus request is consumed once: selecting another row later must not
  // pull focus out of the outline.
  const consumed = useRef(props.focusToken);
  useEffect(() => {
    if (props.focusToken === consumed.current) return;
    consumed.current = props.focusToken;
    const title = rootRef.current?.querySelector<HTMLInputElement>("[data-inspector-title]");
    title?.focus();
    title?.select();
  }, [props.focusToken, selectedId]);

  return (
    <div ref={rootRef} className="mx-auto flex w-full max-w-2xl flex-col px-6 py-8 md:px-12">
      {props.banner}
      {!item ? (
        <FormHeaderFields {...props} />
      ) : item.kind === "question" ? (
        <QuestionFields key={item.id} {...props} question={item} />
      ) : (
        <SectionFields key={item.id} {...props} section={item} />
      )}
    </div>
  );
}

function FormHeaderFields({ definition, store, readOnly }: FormInspectorProps) {
  const t = formsMessages().inspector;
  const titleId = useId();
  const descId = useId();
  return (
    <>
      <label htmlFor={titleId} className={LABEL}>
        {t.formTitle}
      </label>
      <Input
        id={titleId}
        data-inspector-title
        value={definition.title}
        placeholder={formsMessages().outline.untitledForm}
        readOnly={readOnly}
        onChange={(e) => store.setTitle(e.target.value)}
        className="h-10 text-base font-medium md:pointer-fine:text-base"
      />
      <label htmlFor={descId} className={cn(LABEL, "mt-6")}>
        {t.formDescription}
      </label>
      <Textarea
        id={descId}
        value={definition.description}
        placeholder={t.formDescriptionPlaceholder}
        readOnly={readOnly}
        onChange={(e) => store.setDescription(e.target.value)}
        className="min-h-24"
      />
    </>
  );
}

function ItemActions({
  id,
  onDuplicate,
  onDelete,
  readOnly,
}: {
  id: string;
  onDuplicate: (id: string) => void;
  onDelete: (id: string) => void;
  readOnly?: boolean;
}) {
  const t = formsMessages().inspector;
  if (readOnly) return null;
  return (
    <div className="ml-auto flex items-center gap-1">
      <Tooltip>
        <TooltipTrigger asChild>
          <Button variant="ghost" size="icon" className="size-8" aria-label={t.duplicate} onClick={() => onDuplicate(id)}>
            <IconCopy size={16} aria-hidden />
          </Button>
        </TooltipTrigger>
        <TooltipContent>{t.duplicate}</TooltipContent>
      </Tooltip>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button variant="ghost" size="icon" className="size-8" aria-label={t.delete} onClick={() => onDelete(id)}>
            <IconTrash size={16} aria-hidden />
          </Button>
        </TooltipTrigger>
        <TooltipContent>{t.delete}</TooltipContent>
      </Tooltip>
    </div>
  );
}

function SwitchRow({
  checked,
  onCheckedChange,
  label,
  hint,
  disabled,
  extra,
}: {
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  label: string;
  hint?: string;
  disabled?: boolean;
  /** Under the hint, outside its description (a Learn more link). */
  extra?: ReactNode;
}) {
  const id = useId();
  const hintId = useId();
  return (
    <div className="flex min-h-10 items-start gap-3 py-2">
      <Switch
        id={id}
        checked={checked}
        onCheckedChange={onCheckedChange}
        disabled={disabled}
        aria-describedby={hint ? hintId : undefined}
        className="mt-0.5"
      />
      <div className="flex min-w-0 flex-col gap-0.5">
        <label htmlFor={id} className="text-sm">
          {label}
        </label>
        {hint && (
          <span id={hintId} className="text-xs text-muted-foreground">
            {hint}
          </span>
        )}
        {extra}
      </div>
    </div>
  );
}

/**
 * The question title. `/` typed into an empty title opens the type menu (the
 * Type select's types): Up/Down move, Enter or a click picks one and clears
 * the slash, Escape closes it and keeps the slash as text.
 */
function QuestionTitleInput({
  id,
  question,
  store,
  onAddAfter,
  readOnly,
}: {
  id: string;
  question: FormQuestion;
  store: FormStore;
  onAddAfter: (question: FormQuestion) => void;
  readOnly?: boolean;
}) {
  const t = formsMessages().inspector;
  const types = formsMessages().types;
  const listId = useId();
  const [menuOpen, setMenuOpen] = useState(false);
  const [active, setActive] = useState(0);
  // Closes by itself once the title is anything but the slash, whoever
  // typed it.
  const open = menuOpen && !readOnly && question.title === "/";
  const optionId = (index: number) => `${listId}-${index}`;

  const choose = (type: FormQuestionType) => {
    setMenuOpen(false);
    store.setQuestionType(question.id, type);
    store.updateQuestion(question.id, { title: "" });
  };

  return (
    <div className="relative">
      <Input
        id={id}
        data-inspector-title
        role="combobox"
        aria-autocomplete="none"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-activedescendant={open ? optionId(active) : undefined}
        value={question.title}
        placeholder={t.questionPlaceholder}
        readOnly={readOnly}
        onChange={(e) => {
          const value = e.target.value;
          store.updateQuestion(question.id, { title: value });
          if (question.title === "" && value === "/") {
            setActive(Math.max(0, QUESTION_TYPE_ORDER.indexOf(question.type)));
            setMenuOpen(true);
          }
        }}
        onBlur={() => setMenuOpen(false)}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing || readOnly) return;
          if (open) {
            const count = QUESTION_TYPE_ORDER.length;
            if (e.key === "ArrowDown" || e.key === "ArrowUp") {
              e.preventDefault();
              setActive((i) => (i + (e.key === "ArrowDown" ? 1 : count - 1)) % count);
              return;
            }
            if (e.key === "Enter") {
              e.preventDefault();
              choose(QUESTION_TYPE_ORDER[active]);
              return;
            }
            if (e.key === "Escape") {
              e.preventDefault();
              e.stopPropagation();
              setMenuOpen(false);
              return;
            }
            if (e.key === "Tab") setMenuOpen(false);
          }
          if (e.key === "Enter") {
            e.preventDefault();
            onAddAfter(question);
          }
        }}
        className="h-10 text-base font-medium md:pointer-fine:text-base"
      />
      {open && (
        <div
          id={listId}
          role="listbox"
          aria-label={t.typeMenu}
          className="absolute top-full left-0 z-50 mt-1 w-full max-w-60 rounded-md border bg-popover p-1 text-popover-foreground shadow-md"
        >
          {QUESTION_TYPE_ORDER.map((type, index) => (
            <div
              key={type}
              id={optionId(index)}
              role="option"
              aria-selected={index === active}
              // Keep focus (and the caret) in the title.
              onMouseDown={(e) => e.preventDefault()}
              onMouseMove={() => setActive(index)}
              onClick={() => choose(type)}
              className={cn(
                "flex cursor-default items-center gap-2 rounded-sm px-2 py-1.5 text-sm select-none pointer-coarse:min-h-11",
                index === active && "bg-accent text-accent-foreground",
              )}
            >
              <QuestionTypeGlyph type={type} className="text-muted-foreground" />
              {types[type]}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function QuestionFields({
  definition,
  question,
  store,
  onAddAfter,
  onDuplicate,
  onDelete,
  readOnly,
}: FormInspectorProps & { question: FormQuestion }) {
  const t = formsMessages().inspector;
  const types = formsMessages().types;
  const titleId = useId();
  const descId = useId();

  const { crumb } = useMemo(() => {
    const outline = buildOutline(definition);
    const total = outline.reduce((n, s) => n + s.questions.length, 0);
    for (const section of outline) {
      const entry = section.questions.find((q) => q.question.id === question.id);
      if (entry) {
        const parts = [];
        if (section.section) {
          parts.push(
            t.crumbSection(
              section.number,
              section.section.title.trim() || formsMessages().outline.untitledSection,
            ),
          );
        }
        parts.push(t.crumbQuestion(entry.number, total));
        return { crumb: parts.join(" / ") };
      }
    }
    return { crumb: "" };
  }, [definition, question.id, t]);

  const isText = question.type === "short" || question.type === "paragraph";
  // Branching needs somewhere to go: a second section.
  const canBranch =
    BRANCHING_QUESTION_TYPES.has(question.type) && formPages(definition).length > 1;

  return (
    <>
      <div className="mb-6 flex items-center gap-2">
        <span className="truncate text-xs text-muted-foreground">{crumb}</span>
        <ItemActions id={question.id} onDuplicate={onDuplicate} onDelete={onDelete} readOnly={readOnly} />
      </div>
      <label htmlFor={titleId} className={LABEL}>
        {t.question}
      </label>
      <QuestionTitleInput
        id={titleId}
        question={question}
        store={store}
        onAddAfter={onAddAfter}
        readOnly={readOnly}
      />
      {question.description !== undefined && (
        <Textarea
          id={descId}
          aria-label={t.descriptionPlaceholder}
          value={question.description}
          placeholder={t.descriptionPlaceholder}
          readOnly={readOnly}
          onChange={(e) => store.updateQuestion(question.id, { description: e.target.value })}
          className="mt-3 min-h-16"
        />
      )}

      <div className="mt-6 flex flex-wrap gap-4">
        <div className="w-full sm:w-60">
          <span className={LABEL}>{t.type}</span>
          <Select
            value={question.type}
            disabled={readOnly}
            onValueChange={(value) => store.setQuestionType(question.id, value as FormQuestionType)}
          >
            <SelectTrigger className="w-full" aria-label={t.type}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {QUESTION_TYPE_ORDER.map((type) => (
                <SelectItem key={type} value={type}>
                  <QuestionTypeGlyph type={type} className="text-muted-foreground" />
                  {types[type]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>

      {OPTION_QUESTION_TYPES.has(question.type) && (
        <OptionsTable
          definition={definition}
          question={question}
          store={store}
          readOnly={readOnly}
          showGoTo={canBranch && questionBranches(question)}
        />
      )}
      {question.type === "scale" && <ScaleFields question={question} store={store} readOnly={readOnly} />}
      {question.type === "rating" && <RatingFields question={question} store={store} readOnly={readOnly} />}
      {question.type === "datetime" && (
        <FormDateTimeRangeEditor
          question={question}
          store={store}
          timeZone={definition.settings.timeZone}
          readOnly={readOnly}
        />
      )}

      <hr className="my-6" />
      <SwitchRow
        checked={question.required}
        onCheckedChange={(required) => store.updateQuestion(question.id, { required })}
        label={t.required}
        hint={t.requiredHint}
        disabled={readOnly}
      />
      <SwitchRow
        checked={question.description !== undefined}
        onCheckedChange={(on) => store.updateQuestion(question.id, { description: on ? "" : null })}
        label={t.description}
        disabled={readOnly}
      />
      {/* Shown on a one-section form too, off and disabled, so authors
          learn branching exists and what it needs. */}
      {BRANCHING_QUESTION_TYPES.has(question.type) && (
        <SwitchRow
          checked={canBranch && questionBranches(question)}
          onCheckedChange={(on) => store.setQuestionBranching(question.id, on)}
          label={t.branching}
          hint={canBranch ? t.branchingHint : t.branchingNeedsSection}
          disabled={readOnly || !canBranch}
          extra={
            <LearnMoreLink topic="branching" label={t.learnBranching}>
              {t.learnMore}
            </LearnMoreLink>
          }
        />
      )}
      {isText && (
        <>
          <hr className="my-6" />
          <ValidationFields question={question} store={store} readOnly={readOnly} />
        </>
      )}
    </>
  );
}

function SortableOption({
  id,
  disabled,
  children,
}: {
  id: string;
  disabled?: boolean;
  children: (handle: ReactNode) => ReactNode;
}) {
  const { setNodeRef, transform, transition, attributes, listeners, isDragging } = useSortable({
    id,
    disabled,
  });
  const t = formsMessages().inspector;
  // touch-none: the browser would take a finger's first move as a pan and
  // cancel the pointer stream before the drag starts. On a coarse pointer the
  // grip grows to a finger-sized target; the negative margins keep its 24px
  // footprint so the option row does not reflow.
  const handle = (
    <button
      type="button"
      className="grid size-6 shrink-0 cursor-grab touch-none place-items-center rounded-sm text-muted-foreground/60 outline-none hover:text-muted-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:cursor-default pointer-coarse:-my-1 pointer-coarse:-mr-3 pointer-coarse:-ml-2 pointer-coarse:size-11"
      aria-label={t.dragOption}
      disabled={disabled}
      {...attributes}
      {...listeners}
    >
      <IconGripVertical size={14} aria-hidden />
    </button>
  );
  return (
    <div
      ref={setNodeRef}
      style={{ transform: DndCSS.Translate.toString(transform), transition }}
      className={cn(
        "flex flex-col border-b bg-background py-1.5 pr-2 pl-2 last:border-b-0",
        isDragging && "relative z-10 shadow-md",
      )}
    >
      {children(handle)}
    </div>
  );
}

function OptionsTable({
  definition,
  question,
  store,
  readOnly,
  showGoTo,
}: {
  definition: FormDefinition;
  question: FormQuestion;
  store: FormStore;
  readOnly?: boolean;
  /** Each option's Go-to select: branching is on and there is a second section. */
  showGoTo: boolean;
}) {
  const t = formsMessages().inspector;
  const options = useMemo(() => question.options ?? [], [question.options]);
  const [focusOptionId, setFocusOptionId] = useState<string | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const numbers = useMemo(() => sectionNumbers(definition), [definition]);
  const sections = useMemo(
    () => definition.items.filter((i): i is FormSection => i.kind === "section"),
    [definition.items],
  );
  // Where an option without a target goes: on the last section that is
  // submitting, so the default entry says so instead of "Next section".
  const { implicitSubmit, revisits } = useMemo(() => {
    const page = buildOutline(definition).find((s) =>
      s.questions.some((q) => q.question.id === question.id),
    );
    const entry = page?.questions.find((q) => q.question.id === question.id);
    // Options whose target goes back to an answered (or its own) section:
    // the warning's words and the later section to go to instead.
    const back = new Map<string, { text: string; fix: SectionRef | null }>();
    const outlineT = formsMessages().outline;
    for (const b of entry?.branches ?? []) {
      if (b.revisit && b.target.kind === "section") {
        const self = b.target.sectionId === page?.section?.id;
        back.set(b.optionId, {
          text: self
            ? outlineT.revisitSelfShort
            : outlineT.revisit(b.target.title.trim() || outlineT.section(b.target.number)),
          fix: b.revisitFix,
        });
      }
    }
    return { implicitSubmit: page?.defaultTarget.kind === "submit", revisits: back };
  }, [definition, question.id]);
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  useEffect(() => {
    if (!focusOptionId) return;
    const input = listRef.current?.querySelector<HTMLInputElement>(
      `[data-option-id="${CSS.escape(focusOptionId)}"]`,
    );
    if (input) {
      input.focus();
      setFocusOptionId(null);
    }
  }, [focusOptionId, options]);

  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    const to = options.findIndex((o) => o.id === over.id);
    if (to !== -1) store.moveOption(question.id, String(active.id), to);
  };

  const Marker = question.type === "checkboxes" ? IconSquare : IconCircle;

  return (
    <div className="mt-6">
      <span className={LABEL}>{t.options}</span>
      <div ref={listRef} className="overflow-hidden rounded-lg border">
        <DndContext
          sensors={sensors}
          collisionDetection={closestCenter}
          modifiers={[restrictToVerticalAxis]}
          onDragEnd={handleDragEnd}
        >
          <SortableContext items={options.map((o) => o.id)} strategy={verticalListSortingStrategy}>
            {options.map((option, index) => {
              const label = option.label || t.optionPlaceholder(index + 1);
              return (
                <SortableOption key={option.id} id={option.id} disabled={readOnly}>
                  {(handle) => (
                    <>
                      <div className="flex min-h-9 items-center gap-3">
                      {handle}
                      {question.type === "dropdown" ? (
                        <span className="w-4 shrink-0 text-right text-xs text-muted-foreground tabular-nums">
                          {index + 1}.
                        </span>
                      ) : (
                        <Marker size={16} className="shrink-0 text-muted-foreground" aria-hidden />
                      )}
                      <input
                        data-option-id={option.id}
                        value={option.label}
                        aria-label={t.optionPlaceholder(index + 1)}
                        placeholder={t.optionPlaceholder(index + 1)}
                        readOnly={readOnly}
                        onChange={(e) => store.setOptionLabel(question.id, option.id, e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" && !e.nativeEvent.isComposing && !readOnly) {
                            e.preventDefault();
                            setFocusOptionId(store.addOption(question.id, "", option.id));
                          } else if (
                            e.key === "Backspace" &&
                            option.label === "" &&
                            options.length > 1 &&
                            !readOnly
                          ) {
                            e.preventDefault();
                            const neighbor = options[index - 1] ?? options[index + 1];
                            store.removeOption(question.id, option.id);
                            if (neighbor) setFocusOptionId(neighbor.id);
                          }
                        }}
                        className="h-9 min-w-0 flex-1 rounded-md bg-transparent px-2 text-base caret-primary outline-none placeholder:text-muted-foreground hover:bg-muted/60 focus-visible:bg-background focus-visible:ring-[3px] focus-visible:ring-ring/50 md:pointer-fine:text-sm"
                      />
                      {!readOnly && (
                        <Button
                          variant="ghost"
                          size="icon"
                          className="size-8 shrink-0 text-muted-foreground"
                          aria-label={t.removeOption(label)}
                          disabled={options.length <= 1}
                          onClick={() => store.removeOption(question.id, option.id)}
                        >
                          <IconX size={16} aria-hidden />
                        </Button>
                      )}
                      </div>
                      {/* Go-to sits on its own line under the label: beside it, a
                          fixed-width select squeezed the option text to nothing
                          once the preview was docked. */}
                      {showGoTo && (
                        <div className="flex pr-10 pb-1 pl-16">
                        <Select
                          value={targetValue(option.goTo, numbers, implicitSubmit)}
                          disabled={readOnly}
                          onValueChange={(value) =>
                            store.setOptionGoTo(question.id, option.id, parseTarget(value))
                          }
                        >
                          <SelectTrigger
                            size="sm"
                            className="w-full max-w-72 min-w-0"
                            aria-label={t.goToLabel(label)}
                          >
                            <span className="shrink-0 text-muted-foreground">{t.goTo}:</span>
                            <span className="min-w-0 flex-1 truncate text-left">
                              <SelectValue />
                            </span>
                          </SelectTrigger>
                          <SelectContent>
                            <TargetItems
                              sections={sections}
                              numbers={numbers}
                              dangling={targetValue(option.goTo, numbers) === "missing"}
                              implicitSubmit={implicitSubmit}
                            />
                          </SelectContent>
                        </Select>
                        </div>
                      )}
                      {showGoTo && revisits.has(option.id) && (
                        <div className="flex flex-col gap-1.5 pr-10 pb-1 pl-16 text-xs">
                          <p className="flex items-start gap-1.5">
                            <IconAlertTriangle size={14} className="mt-px shrink-0 text-warning" aria-hidden />
                            <span>{revisits.get(option.id)!.text}</span>
                          </p>
                          {!readOnly && (
                            <div className="pl-5">
                              <RevisitFixButtons
                                from={`${question.title.trim() || formsMessages().outline.untitledQuestion} · ${label}`}
                                fix={revisits.get(option.id)!.fix}
                                onSubmit={() =>
                                  store.setOptionGoTo(question.id, option.id, { kind: "submit" })
                                }
                                onGoTo={(sectionId) =>
                                  store.setOptionGoTo(question.id, option.id, { kind: "section", sectionId })
                                }
                                compact
                              />
                            </div>
                          )}
                        </div>
                      )}
                    </>
                  )}
                </SortableOption>
              );
            })}
          </SortableContext>
        </DndContext>
        {!readOnly && (
          <button
            type="button"
            onClick={() => setFocusOptionId(store.addOption(question.id))}
            className="flex h-10 w-full items-center gap-2 px-3 text-sm font-medium text-primary outline-none hover:bg-muted focus-visible:ring-[3px] focus-visible:ring-inset focus-visible:ring-ring/50"
          >
            <IconPlus size={16} aria-hidden />
            {t.addOption}
          </button>
        )}
      </div>
    </div>
  );
}

/**
 * The "go to" choices: next section, each section by number, submit. Where
 * the implicit target already submits (the last section), the first entry
 * says "Submit form" and stands for both.
 */
function TargetItems({
  sections,
  numbers,
  dangling,
  implicitSubmit,
  exclude,
}: {
  sections: FormSection[];
  numbers: ReadonlyMap<string, number>;
  dangling: boolean;
  implicitSubmit: boolean;
  /** A section left out of the list (a section's own "after" target). */
  exclude?: string;
}) {
  const t = formsMessages().inspector;
  return (
    <>
      <SelectItem value="next">{implicitSubmit ? t.submit : t.next}</SelectItem>
      <SelectSeparator />
      {sections.filter((section) => section.id !== exclude).map((section) => (
        <SelectItem key={section.id} value={`section:${section.id}`}>
          {t.sectionTarget(
            numbers.get(section.id) ?? 0,
            section.title.trim() || formsMessages().outline.untitledSection,
          )}
        </SelectItem>
      ))}
      {!implicitSubmit && (
        <>
          <SelectSeparator />
          <SelectItem value="submit">{t.submit}</SelectItem>
        </>
      )}
      {dangling && (
        <SelectItem value="missing" disabled>
          {t.deletedSection}
        </SelectItem>
      )}
    </>
  );
}

function numberOrUndefined(value: string): number | undefined {
  if (value.trim() === "") return undefined;
  const n = Number(value);
  return Number.isFinite(n) ? n : undefined;
}

function ValidationFields({
  question,
  store,
  readOnly,
}: {
  question: FormQuestion;
  store: FormStore;
  readOnly?: boolean;
}) {
  const t = formsMessages().inspector;
  const rule = question.validation;
  const kind = rule?.kind ?? "none";
  const minId = useId();
  const maxId = useId();
  const patternId = useId();
  const errorId = useId();

  // Both mistakes are silent for respondents: an inverted range rejects every
  // answer, and core skips a broken pattern rather than lock people out.
  const rangeInverted =
    (rule?.kind === "number" || rule?.kind === "length") &&
    rule.min !== undefined &&
    rule.max !== undefined &&
    rule.min > rule.max;
  const patternInvalid = (() => {
    if (rule?.kind !== "regex" || rule.pattern === "") return false;
    try {
      new RegExp(rule.pattern);
      return false;
    } catch {
      return true;
    }
  })();
  const errorProps = (invalid: boolean) =>
    invalid ? { "aria-invalid": true, "aria-describedby": errorId } : {};

  const setKind = (next: string) => {
    if (next === "none") store.setValidation(question.id, null);
    else if (next === "regex") store.setValidation(question.id, { kind: "regex", pattern: "" });
    else store.setValidation(question.id, { kind: next } as FormValidation);
  };

  const setBound = (key: "min" | "max", value: string) => {
    if (!rule || (rule.kind !== "number" && rule.kind !== "length")) return;
    store.setValidation(question.id, { ...rule, [key]: numberOrUndefined(value) });
  };

  return (
    <div>
      <div className="flex min-h-10 items-center gap-3">
        <span className="text-sm">{t.validation}</span>
        <Select value={kind} disabled={readOnly} onValueChange={setKind}>
          <SelectTrigger size="sm" className="ml-auto w-40" aria-label={t.validation}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {(Object.keys(t.validationKinds) as Array<keyof typeof t.validationKinds>).map((k) => (
              <SelectItem key={k} value={k}>
                {t.validationKinds[k]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      {(rule?.kind === "number" || rule?.kind === "length") && (
        <div className="mt-2 grid grid-cols-2 gap-4">
          <div>
            <label htmlFor={minId} className={LABEL}>
              {t.min}
            </label>
            <Input
              id={minId}
              type="number"
              inputMode="numeric"
              value={rule.min ?? ""}
              readOnly={readOnly}
              {...errorProps(rangeInverted)}
              onChange={(e) => setBound("min", e.target.value)}
            />
          </div>
          <div>
            <label htmlFor={maxId} className={LABEL}>
              {t.max}
            </label>
            <Input
              id={maxId}
              type="number"
              inputMode="numeric"
              value={rule.max ?? ""}
              readOnly={readOnly}
              {...errorProps(rangeInverted)}
              onChange={(e) => setBound("max", e.target.value)}
            />
          </div>
          {rangeInverted && (
            <p id={errorId} className="col-span-2 text-xs text-destructive">
              {t.minOverMax}
            </p>
          )}
        </div>
      )}
      {rule?.kind === "regex" && (
        <div className="mt-2">
          <label htmlFor={patternId} className={LABEL}>
            {t.pattern}
          </label>
          <Input
            id={patternId}
            value={rule.pattern}
            placeholder={t.patternPlaceholder}
            readOnly={readOnly}
            spellCheck={false}
            className="font-mono"
            {...errorProps(patternInvalid)}
            onChange={(e) => store.setValidation(question.id, { kind: "regex", pattern: e.target.value })}
          />
          {patternInvalid && (
            <p id={errorId} className="mt-2 text-xs text-destructive">
              {t.invalidPattern}
            </p>
          )}
          <LearnMoreLink topic="validation" label={t.learnValidation} className="mt-2">
            {t.learnMore}
          </LearnMoreLink>
        </div>
      )}
    </div>
  );
}

function ScaleFields({
  question,
  store,
  readOnly,
}: {
  question: FormQuestion;
  store: FormStore;
  readOnly?: boolean;
}) {
  const t = formsMessages().inspector;
  const scale = question.scale ?? { min: 1, max: 5 };
  const minLabelId = useId();
  const maxLabelId = useId();
  const set = (patch: Partial<typeof scale>) => store.setScale(question.id, { ...scale, ...patch });
  return (
    <div className="mt-6 grid grid-cols-2 gap-4">
      <div>
        <span className={LABEL}>{t.scaleFrom}</span>
        <Select value={String(scale.min)} disabled={readOnly} onValueChange={(v) => set({ min: Number(v) })}>
          <SelectTrigger className="w-full" aria-label={t.scaleFrom}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {[0, 1].map((n) => (
              <SelectItem key={n} value={String(n)}>
                {n}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div>
        <span className={LABEL}>{t.scaleTo}</span>
        <Select value={String(scale.max)} disabled={readOnly} onValueChange={(v) => set({ max: Number(v) })}>
          <SelectTrigger className="w-full" aria-label={t.scaleTo}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {[2, 3, 4, 5, 6, 7, 8, 9, 10].map((n) => (
              <SelectItem key={n} value={String(n)}>
                {n}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div>
        <label htmlFor={minLabelId} className={LABEL}>
          {t.scaleMinLabel}
        </label>
        <Input
          id={minLabelId}
          value={scale.minLabel ?? ""}
          readOnly={readOnly}
          onChange={(e) => set({ minLabel: e.target.value })}
        />
      </div>
      <div>
        <label htmlFor={maxLabelId} className={LABEL}>
          {t.scaleMaxLabel}
        </label>
        <Input
          id={maxLabelId}
          value={scale.maxLabel ?? ""}
          readOnly={readOnly}
          onChange={(e) => set({ maxLabel: e.target.value })}
        />
      </div>
    </div>
  );
}

function RatingFields({
  question,
  store,
  readOnly,
}: {
  question: FormQuestion;
  store: FormStore;
  readOnly?: boolean;
}) {
  const t = formsMessages().inspector;
  const max = question.rating?.max ?? 5;
  return (
    <div className="mt-6 w-40">
      <span className={LABEL}>{t.ratingMax}</span>
      <Select value={String(max)} disabled={readOnly} onValueChange={(v) => store.setRatingMax(question.id, Number(v))}>
        <SelectTrigger className="w-full" aria-label={t.ratingMax}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {[3, 4, 5, 6, 7, 8, 9, 10].map((n) => (
            <SelectItem key={n} value={String(n)}>
              {n}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

function SectionFields({
  definition,
  section,
  store,
  onDuplicate,
  onDelete,
  readOnly,
}: FormInspectorProps & { section: FormSection }) {
  const t = formsMessages().inspector;
  const titleId = useId();
  const numbers = useMemo(() => sectionNumbers(definition), [definition]);
  const sections = useMemo(
    () => definition.items.filter((i): i is FormSection => i.kind === "section"),
    [definition.items],
  );
  const number = numbers.get(section.id) ?? 0;
  // The last section's "next" is submitting.
  const last = sections[sections.length - 1]?.id === section.id;
  const value = targetValue(section.next, numbers, last);
  const page = useMemo(
    () => buildOutline(definition).find((p) => p.section?.id === section.id),
    [definition, section.id],
  );
  const fallsInto = page?.fallsInto ?? null;
  const revisitTo = page?.revisit && page.defaultTarget.kind === "section" ? page.defaultTarget : null;
  const outlineT = formsMessages().outline;
  const name = section.title.trim() || outlineT.section(number);

  return (
    <>
      <div className="mb-6 flex items-center gap-2">
        <span className="text-xs text-muted-foreground">{formsMessages().outline.section(number)}</span>
        <ItemActions id={section.id} onDuplicate={onDuplicate} onDelete={onDelete} readOnly={readOnly} />
      </div>
      <label htmlFor={titleId} className={LABEL}>
        {t.sectionTitle}
      </label>
      <Input
        id={titleId}
        data-inspector-title
        value={section.title}
        placeholder={t.sectionTitlePlaceholder}
        readOnly={readOnly}
        onChange={(e) => store.updateSection(section.id, { title: e.target.value })}
        className="h-10 text-base font-medium md:pointer-fine:text-base"
      />
      {section.description !== undefined && (
        <Textarea
          aria-label={t.descriptionPlaceholder}
          value={section.description}
          placeholder={t.descriptionPlaceholder}
          readOnly={readOnly}
          onChange={(e) => store.updateSection(section.id, { description: e.target.value })}
          className="mt-3 min-h-16"
        />
      )}
      {fallsInto && (
        <div
          role="status"
          className="mt-6 flex flex-col gap-3 rounded-md border border-warning/60 bg-background p-3 text-sm"
        >
          <p className="flex items-start gap-2">
            <IconAlertTriangle size={16} className="mt-0.5 shrink-0 text-warning" aria-hidden />
            <span className="flex flex-col gap-0.5">
              <span className="font-medium">
                {outlineT.fallsInto(name, fallsInto.title.trim() || outlineT.section(fallsInto.number))}
              </span>
              <span className="text-xs text-muted-foreground">{outlineT.fallsIntoHint}</span>
            </span>
          </p>
          {!readOnly && (
            <div className="flex flex-wrap gap-2 pl-6">
              <Button
                variant="outline"
                size="sm"
                onClick={() => store.updateSection(section.id, { next: { kind: "submit" } })}
              >
                {outlineT.endHere}
              </Button>
              <Button
                variant="outline"
                size="sm"
                aria-label={outlineT.continueToLabel(
                  name,
                  fallsInto.title.trim() || outlineT.section(fallsInto.number),
                )}
                onClick={() =>
                  store.updateSection(section.id, {
                    next: { kind: "section", sectionId: fallsInto.sectionId },
                  })
                }
              >
                {outlineT.continueTo(fallsInto.number)}
              </Button>
            </div>
          )}
        </div>
      )}
      {revisitTo && (
        <div
          role="status"
          className="mt-6 flex flex-col gap-3 rounded-md border border-warning/60 bg-background p-3 text-sm"
        >
          <p className="flex items-start gap-2">
            <IconAlertTriangle size={16} className="mt-0.5 shrink-0 text-warning" aria-hidden />
            <span className="flex flex-col gap-0.5">
              <span className="font-medium">
                {revisitTo.sectionId === section.id
                  ? outlineT.revisitSelfShort
                  : outlineT.revisit(revisitTo.title.trim() || outlineT.section(revisitTo.number))}
              </span>
              <span className="text-xs text-muted-foreground">{outlineT.revisitHint}</span>
            </span>
          </p>
          {!readOnly && (
            <div className="pl-6">
              <RevisitFixButtons
                from={name}
                fix={page?.revisitFix ?? null}
                onSubmit={() => store.updateSection(section.id, { next: { kind: "submit" } })}
                onGoTo={(sectionId) =>
                  store.updateSection(section.id, { next: { kind: "section", sectionId } })
                }
              />
            </div>
          )}
        </div>
      )}
      <div className="mt-6 w-full sm:w-72">
        <span className={LABEL}>{t.afterSection}</span>
        <Select
          value={value}
          disabled={readOnly}
          onValueChange={(v) => store.updateSection(section.id, { next: parseTarget(v) })}
        >
          <SelectTrigger className="w-full" aria-label={t.afterSection}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <TargetItems
              sections={sections}
              numbers={numbers}
              dangling={value === "missing"}
              implicitSubmit={last}
              // Going to itself only ends the form; keep it listed only while
              // it is the saved value, so the select still shows it.
              exclude={value === `section:${section.id}` ? undefined : section.id}
            />
          </SelectContent>
        </Select>
      </div>
      <hr className="my-6" />
      <SwitchRow
        checked={section.description !== undefined}
        onCheckedChange={(on) => store.updateSection(section.id, { description: on ? "" : null })}
        label={t.description}
        disabled={readOnly}
      />
    </>
  );
}
