import { useEffect, useId, useRef, type KeyboardEvent, type MouseEvent, type ReactNode } from "react";
import {
  IconCheck,
  IconChevronDown,
  IconChevronUp,
  IconX,
} from "@tabler/icons-react";
import { isImeKeyEvent, matchesCombo, withShortcut } from "@wafflebase/core/keymap";
import type { EditorAPI, FieldList, PersonField } from "@wafflebase/docs";
import { Loader } from "@/components/loader";
import { SIDE_PANEL_CLASS } from "@/components/side-panel-layout";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { FieldAnswer } from "./field-answer";
import { answerText, groupFields, missingFields } from "./field-view";
import { docsFieldsMessages } from "./messages";
import { usePersonFill } from "./use-person-fill";

interface DocsFieldsPanelProps {
  editor: EditorAPI | null;
  list: FieldList;
  /** List the answers, and let none be changed. */
  readOnly?: boolean;
  onClose: () => void;
}

/**
 * The blanks of an official form as a list to fill in, beside the page
 * (docs/design/docs/docs-fillable-forms.md, "Filling in the editor"). Going to
 * a field shows its blank in the page. Only here are the fields that only the
 * person may fill, which no agent can.
 */
export function DocsFieldsPanel({
  editor,
  list,
  readOnly = false,
  onClose,
}: DocsFieldsPanelProps) {
  const t = docsFieldsMessages();
  const panel = useRef<HTMLElement>(null);
  const { fields, failed, selected, select, write, read } = usePersonFill(editor, list);

  // So that Tab and the shortcuts start here, and no phone keyboard opens.
  useEffect(() => panel.current?.focus({ preventScroll: true }), []);

  const focusField = (id: string) => {
    const item = panel.current?.querySelector<HTMLElement>(
      `[data-field="${CSS.escape(id)}"]`,
    );
    const target = item?.querySelector<HTMLElement>("[data-field-input]");
    target?.focus({ preventScroll: true });
    item?.scrollIntoView({ block: "nearest" });
  };
  const step = (by: 1 | -1) => {
    if (!fields) return;
    const at = fields.findIndex((field) => field.id === selected?.id);
    const next = at < 0 ? (by > 0 ? 0 : fields.length - 1) : at + by;
    if (fields[next]) focusField(fields[next].id);
  };

  const title = readOnly ? t.readOnlyTitle : t.title;
  const close = () => {
    onClose();
    editor?.focus();
  };
  const handleKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    if (e.defaultPrevented || isImeKeyEvent(e.nativeEvent)) return;
    if (matchesCombo(e, { key: "Escape" })) {
      e.preventDefault();
      close();
      return;
    }
    const up = matchesCombo(e, { key: "ArrowUp", alt: true });
    if (!up && !matchesCombo(e, { key: "ArrowDown", alt: true })) return;
    e.preventDefault();
    step(up ? -1 : 1);
  };

  const missing = fields && missingFields(list, fields);
  const first = missing && (missing.required[0] ?? missing.oneOf[0]?.[0]);
  const left = missing ? missing.required.length + missing.oneOf.length : 0;
  const blanks = fields?.filter((field) => field.places.length > 0) ?? [];
  const labels = new Map(list.fields.map((field) => [field.id, field.label]));

  return (
    <aside
      ref={panel}
      tabIndex={-1}
      className={cn(SIDE_PANEL_CLASS, "outline-none")}
      aria-label={title}
      onKeyDown={handleKeyDown}
    >
      <header className="flex items-center gap-2 border-b px-4 py-3 pointer-coarse:py-0.5 pointer-coarse:pr-1">
        <h2 className="mr-auto text-sm font-semibold">{title}</h2>
        <PanelButton label={withShortcut(t.previous, "Alt+ArrowUp")} onClick={() => step(-1)} disabled={!fields}>
          <IconChevronUp size={16} aria-hidden="true" />
        </PanelButton>
        <PanelButton label={withShortcut(t.next, "Alt+ArrowDown")} onClick={() => step(1)} disabled={!fields}>
          <IconChevronDown size={16} aria-hidden="true" />
        </PanelButton>
        <PanelButton label={t.close} onClick={(e) => (e.detail === 0 ? close() : onClose())}>
          <IconX size={16} aria-hidden="true" />
        </PanelButton>
      </header>

      {failed ? (
        <p role="alert" className="px-4 py-6 text-center text-sm text-destructive">
          {t.loadFailed}
        </p>
      ) : !fields ? (
        <Loader />
      ) : (
        <>
          <div className="flex flex-wrap items-baseline justify-between gap-x-3 border-b px-4 py-2 text-xs text-muted-foreground">
            <div role="status">
              {first === undefined || first === null ? (
                t.complete
              ) : (
                <button
                  type="button"
                  className="focus-ring cursor-pointer rounded-sm font-medium text-primary underline-offset-2 hover:underline pointer-coarse:min-h-11"
                  onClick={() => focusField(first)}
                >
                  {t.missing(left)}
                </button>
              )}
            </div>
            <span>
              {t.filled(blanks.filter((field) => field.filled).length, blanks.length)}
            </span>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto pb-4">
            {groupFields(fields).map((group) => (
              // Keyed by its first field: a form may come back to a group.
              <section key={group.fields[0].id} aria-label={group.name}>
                {group.name && (
                  <h3 className="px-4 pt-4 pb-1 text-xs font-semibold text-muted-foreground">
                    {group.name}
                  </h3>
                )}
                {group.fields.map((field) => (
                  <FieldItem
                    key={field.id}
                    field={field}
                    selected={field.id === selected?.id}
                    onSelect={(cell) => select({ id: field.id, ...cell })}
                    oneOf={missing?.oneOf
                      .find((ids) => ids.includes(field.id))
                      ?.map((id) => labels.get(id))
                      .join(", ")}
                    readOnly={readOnly}
                  >
                    {(labelId, describedBy) => (
                      <FieldAnswer
                        field={field}
                        labelId={labelId}
                        describedBy={describedBy}
                        write={(value, was, allowOverflow) =>
                          write(field.id, value, was, allowOverflow)
                        }
                        readNow={() => read()?.find(({ id }) => id === field.id)}
                        onNext={() => step(1)}
                      />
                    )}
                  </FieldItem>
                ))}
              </section>
            ))}
          </div>
        </>
      )}
    </aside>
  );
}

function PanelButton({
  label,
  children,
  ...props
}: {
  label: string;
  onClick: (e: MouseEvent) => void;
  disabled?: boolean;
  children: ReactNode;
}) {
  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      className="h-6 w-6 p-0 pointer-coarse:size-11"
      aria-label={label}
      title={label}
      {...props}
    >
      {children}
    </Button>
  );
}

function FieldItem({
  field,
  selected,
  onSelect,
  oneOf,
  readOnly,
  children,
}: {
  field: PersonField;
  selected: boolean;
  onSelect: (cell?: { row: number; column: string }) => void;
  /** Labels of the group that still needs one answer. */
  oneOf?: string;
  readOnly: boolean;
  children: (labelId: string, describedBy: string | undefined) => ReactNode;
}) {
  const t = docsFieldsMessages();
  const labelId = useId();
  const helpId = useId();
  const signature = field.places.length === 0 && !field.problem;
  // Nothing to type in: the name itself is what the keyboard goes to.
  const plain = readOnly || signature || field.problem !== undefined;
  const help = [
    field.problem && t.problems[field.problem],
    field.help,
    signature && !readOnly && t.sign,
    oneOf && t.oneOf(oneOf),
  ].filter((text): text is string => Boolean(text));

  const name = (
    <>
      <span>{field.label}</span>
      {field.required && (
        <>
          <span aria-hidden="true" className="text-destructive">
            {" *"}
          </span>
          <span className="sr-only"> ({t.required})</span>
        </>
      )}
    </>
  );
  // What only the person may see is not repeated to everyone who may read.
  const text = readOnly && !field.personOnly ? answerText(field) : "";

  return (
    <div
      data-field={field.id}
      // React's focus bubbles: whatever in here takes it, this is the field.
      onFocus={(e) => {
        const cell = e.target.closest<HTMLElement>("[data-column]")?.dataset;
        onSelect(
          cell?.column === undefined
            ? undefined
            : { row: Number(cell.row), column: cell.column },
        );
      }}
      className={cn("flex flex-col gap-1.5 px-4 py-2.5", selected && "bg-muted/60")}
    >
      <div className="flex items-start gap-2 text-sm font-medium">
        {plain ? (
          <button
            type="button"
            id={labelId}
            data-field-input=""
            aria-describedby={help.length > 0 ? helpId : undefined}
            className="focus-ring min-w-0 flex-1 cursor-pointer rounded-sm text-left break-words pointer-coarse:min-h-11"
            // A tap focuses no button in Safari.
            onClick={() => onSelect()}
          >
            {name}
          </button>
        ) : (
          <div id={labelId} className="min-w-0 flex-1 break-words">
            {name}
          </div>
        )}
        {field.filled && (
          <span className="mt-0.5 shrink-0 text-primary">
            <IconCheck size={16} aria-hidden="true" />
            <span className="sr-only">{t.isFilled}</span>
          </span>
        )}
      </div>
      {help.length > 0 && (
        <div id={helpId} className="flex flex-col gap-1 text-xs text-muted-foreground">
          {help.map((line) => (
            <p key={line} className="break-words whitespace-pre-line">
              {line}
            </p>
          ))}
        </div>
      )}
      {readOnly && field.filled !== null && (
        <p className={cn("text-sm break-words whitespace-pre-line", !text && "text-muted-foreground")}>
          {text || (field.filled ? t.isFilled : t.empty)}
        </p>
      )}
      {!plain && children(labelId, help.length > 0 ? helpId : undefined)}
    </div>
  );
}

export default DocsFieldsPanel;
