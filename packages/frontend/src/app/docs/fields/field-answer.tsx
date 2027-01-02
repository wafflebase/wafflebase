import { useEffect, useId, useRef, useState, type FocusEvent, type KeyboardEvent, type ReactNode } from "react";
import { isImeKeyEvent, matchesCombo } from "@wafflebase/core/keymap";
import type { FieldValue, PersonField, PersonFillMerge } from "@wafflebase/docs";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { docsFieldsMessages } from "./messages";
import { useAnswer, type Answer } from "./use-answer";
import type { WriteAnswer } from "./use-person-fill";

type Rows = Record<string, string>[];

interface FieldAnswerProps {
  field: PersonField;
  /** Id of the element that names the field. */
  labelId: string;
  /** Ids of its help, if any. */
  describedBy?: string;
  write: (
    value: FieldValue | null | PersonFillMerge,
    was: FieldValue | null,
    allowOverflow: boolean,
  ) => ReturnType<WriteAnswer<string>>;
  onNext: (from: HTMLElement) => void;
}

/** The input for a field, of the field's own kind. */
export function FieldAnswer(props: FieldAnswerProps) {
  switch (props.field.type) {
    case "choice":
      return <ChoiceAnswer {...props} />;
    case "rows":
      return <RowsAnswer {...props} />;
    default:
      return <TextAnswer {...props} />;
  }
}

/** To the input that `from` belongs to, for a button that goes away when pressed. */
function focusInput(from: HTMLElement) {
  const cell = from.closest("[data-column]")?.querySelector("input");
  (cell ?? from.closest("[data-field]")?.querySelector<HTMLElement>("[data-field-input]"))?.focus();
}

/** Text as the engine puts it in the document. */
const asStored = (typed: string) =>
  typed.replace(/\r\n?/g, "\n").normalize("NFC").trim();

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

function TextAnswer({ field, labelId, describedBy, write, onNext }: FieldAnswerProps) {
  const t = docsFieldsMessages();
  const current = typeof field.value === "string" ? field.value : null;
  const answer = useAnswer<string>(
    current,
    write,
    field.type === "digits" ? (typed) => typed.replace(/\D/g, "") : asStored,
  );
  // A date that a person began in the page, or wrote their own way.
  const odd = field.type === "date" && current !== null && !ISO_DAY.test(current);
  return (
    <AnswerInput
      answer={answer}
      kind={field.type === "date" ? "date" : field.type === "digits" ? "digits" : field.multiline ? "multiline" : "text"}
      labelledBy={labelId}
      describedBy={describedBy}
      required={field.required}
      secret={field.personOnly}
      onNext={onNext}
      focusTarget
      note={
        odd && !answer.dirty
          ? t.inDocument(current)
          : field.type === "digits" && field.length
            ? t.digits(field.length, field.exact)
            : undefined
      }
    />
  );
}

/** A text, date or digits input with what is wrong with its answer under it. */
function AnswerInput({
  answer,
  kind,
  labelledBy,
  describedBy,
  required,
  secret,
  onNext,
  focusTarget,
  note,
}: {
  answer: Answer<string>;
  kind: "text" | "multiline" | "date" | "digits";
  labelledBy: string;
  describedBy?: string;
  required?: boolean;
  secret?: boolean;
  onNext: (from: HTMLElement) => void;
  focusTarget?: boolean;
  note?: string;
}) {
  const errorId = useId();
  const noteId = useId();
  /** A date typed in part reads as empty, which would clear the blank. */
  const readable = (input: HTMLElement) =>
    kind !== "date" || !(input as HTMLInputElement).validity.badInput;
  const commit = (input: HTMLElement) => answer.commit(readable(input));
  const shared = {
    value: answer.value ?? "",
    "aria-labelledby": labelledBy,
    "aria-describedby":
      [describedBy, note && noteId, answer.error && errorId]
        .filter(Boolean)
        .join(" ") || undefined,
    "aria-invalid": answer.error ? true : undefined,
    "aria-required": required || undefined,
    "data-field-input": focusTarget ? "" : undefined,
    autoComplete: "off",
    // Some browsers check spelling on a server of theirs.
    spellCheck: secret ? false : undefined,
    onBlur: (e: FocusEvent<HTMLElement>) => void commit(e.currentTarget),
    onKeyDown: async (e: KeyboardEvent) => {
      if (isImeKeyEvent(e.nativeEvent)) return;
      if (matchesCombo(e, { key: "Escape" }) && answer.dirty) {
        e.preventDefault();
        answer.revert();
      } else if (kind !== "multiline" && matchesCombo(e, { key: "Enter" })) {
        e.preventDefault();
        const input = e.currentTarget as HTMLElement;
        // One that is refused stays in sight, and so does a person who went elsewhere.
        if ((await commit(input)) && document.activeElement === input) onNext(input);
      }
    },
  };
  const change = (input: HTMLInputElement | HTMLTextAreaElement) =>
    answer.change(input.value.trim() === "" ? null : input.value, readable(input));
  return (
    <div className="flex flex-col gap-1">
      {kind === "multiline" ? (
        <Textarea {...shared} rows={3} onChange={(e) => change(e.target)} />
      ) : (
        <Input
          {...shared}
          type={kind === "date" ? "date" : "text"}
          max={kind === "date" ? "9999-12-31" : undefined}
          value={kind === "date" && !ISO_DAY.test(shared.value) ? "" : shared.value}
          inputMode={kind === "digits" ? "numeric" : undefined}
          enterKeyHint="next"
          onChange={(e) => change(e.target)}
        />
      )}
      {note && (
        <p id={noteId} className="text-xs text-muted-foreground">
          {note}
        </p>
      )}
      <AnswerProblem id={errorId} answer={answer} />
    </div>
  );
}

function AnswerProblem<T extends string | string[]>({
  id,
  answer,
}: {
  id: string;
  answer: Answer<T>;
}) {
  const t = docsFieldsMessages();
  if (!answer.error) return null;
  return (
    <div className="flex flex-col items-start gap-1.5">
      <p id={id} role="alert" className="text-xs text-destructive">
        {t.errors[answer.error]}
      </p>
      {answer.error === "OVERFLOW" && (
        <SmallButton onClick={answer.writeAnyway}>{t.writeAnyway}</SmallButton>
      )}
      {answer.error === "CHANGED_MEANWHILE" && (
        <div className="flex flex-wrap gap-1.5">
          <SmallButton onClick={answer.replace}>{t.replace}</SmallButton>
          <SmallButton onClick={answer.revert}>{t.keep}</SmallButton>
        </div>
      )}
    </div>
  );
}

function SmallButton({
  onClick,
  children,
}: {
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      className="h-7 px-2 text-xs"
      onClick={(e) => {
        focusInput(e.currentTarget);
        onClick();
      }}
    >
      {children}
    </Button>
  );
}

function ChoiceAnswer({ field, labelId, describedBy, write }: FieldAnswerProps) {
  const t = docsFieldsMessages();
  const id = useId();
  const errorId = useId();
  const options = field.options ?? [];
  const current = toOptions(field.value);
  // One string for a single choice, as the engine takes and gives it.
  const answer = useAnswer<string[]>(current, (next, was, allowOverflow) =>
    write(fromOptions(next, field), same(was, current) ? field.value : fromOptions(was, field), allowOverflow),
  );
  const chosen = answer.value ?? [];
  const pick = (next: string[]) => {
    answer.change(next.length > 0 ? next : null);
    void answer.commit();
  };
  const described =
    [describedBy, answer.error && errorId].filter(Boolean).join(" ") || undefined;
  const row = "flex items-start gap-2 text-sm pointer-coarse:min-h-11 pointer-coarse:items-center";
  // Where the keyboard lands: the choice made, or else the first.
  const landing = Math.max(0, options.findIndex((option) => chosen.includes(option)));
  return (
    <div className="flex flex-col items-start gap-1.5">
      {field.multiple ? (
        <div
          role="group"
          aria-labelledby={labelId}
          aria-describedby={described}
          className="grid w-full gap-2"
        >
          {options.map((option, i) => (
            <label key={option} className={row}>
              <Checkbox
                className="mt-0.5 pointer-coarse:mt-0"
                checked={chosen.includes(option)}
                onCheckedChange={(on) =>
                  pick(options.filter((o) => (o === option ? on === true : chosen.includes(o))))
                }
                data-field-input={i === 0 ? "" : undefined}
              />
              {option}
            </label>
          ))}
        </div>
      ) : (
        <div className="flex w-full items-start gap-2">
          <RadioGroup
            // Two marked by hand where the form takes one: none is the answer.
            value={chosen.length === 1 ? chosen[0] : ""}
            onValueChange={(option) => pick([option])}
            aria-labelledby={labelId}
            aria-describedby={described}
            aria-required={field.required || undefined}
            className="min-w-0 flex-1"
          >
            {options.map((option, i) => (
              <label key={option} htmlFor={`${id}-${i}`} className={row}>
                <RadioGroupItem
                  id={`${id}-${i}`}
                  className="mt-0.5 pointer-coarse:mt-0"
                  value={option}
                  data-field-input={i === landing ? "" : undefined}
                />
                {option}
              </label>
            ))}
          </RadioGroup>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            // Keeps its place, so that a choice moves nothing under the pointer.
            className={cn(
              "h-6 px-1.5 text-xs text-muted-foreground pointer-coarse:h-11",
              chosen.length === 0 && "invisible",
            )}
            onClick={(e) => {
              focusInput(e.currentTarget);
              pick([]);
            }}
          >
            {t.clear}
          </Button>
        </div>
      )}
      {!field.multiple && chosen.length > 1 && (
        <p className="text-xs text-muted-foreground">{t.inDocument(chosen.join(", "))}</p>
      )}
      <AnswerProblem id={errorId} answer={answer} />
    </div>
  );
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

function toOptions(value: FieldValue | null): string[] | null {
  if (value === null) return null;
  return typeof value === "string" ? [value] : (value as string[]);
}

function fromOptions(value: string[] | null, field: PersonField): FieldValue | null {
  return value && !field.multiple && value.length === 1 ? value[0] : value;
}

function RowsAnswer({ field, labelId, describedBy, write, onNext }: FieldAnswerProps) {
  const t = docsFieldsMessages();
  const rows = (field.value ?? []) as Rows;
  const columns = field.columns ?? [];
  const most = field.maxRows ?? 0;
  const [added, setAdded] = useState(0);
  const shown = Math.min(most, Math.max(rows.length, added, 1));
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (added > 0) list.current?.querySelector<HTMLElement>(`[data-row="${added - 1}"] input`)?.focus();
  }, [added]);

  /** Only this cell has to be as it was: others may be filling in the rest. */
  const writeCell =
    (row: number, column: string): WriteAnswer<string> =>
    (next, was, allowOverflow) =>
      write(
        (now) => {
          const all = ((now ?? []) as Rows).map((cells) => ({ ...cells }));
          if ((all[row]?.[column] ?? null) !== was) return undefined;
          while (all.length <= row) all.push({});
          if (next === null) delete all[row][column];
          else all[row][column] = next;
          while (all.length > 0 && Object.keys(all[all.length - 1]).length === 0) all.pop();
          return all.length > 0 ? all : null;
        },
        null,
        allowOverflow,
      );

  /** Enter goes through the cells before it leaves for the next field. */
  const nextCell = (from: HTMLElement) => {
    const cells = Array.from(
      from.closest("[data-field-rows]")?.querySelectorAll("input") ?? [],
    );
    const next = cells[cells.indexOf(from as HTMLInputElement) + 1];
    if (next) next.focus();
    else onNext(from);
  };

  return (
    <div ref={list} data-field-rows="" role="group" aria-labelledby={labelId} aria-describedby={describedBy} className="flex flex-col items-start gap-3">
      {Array.from({ length: shown }, (_, row) => (
        <fieldset key={row} className="flex w-full min-w-0 flex-col gap-2">
          <legend className="mb-1 text-xs font-medium text-muted-foreground">{t.row(row + 1)}</legend>
          {columns.map(({ id, label }, i) => (
            <Cell
              key={id}
              at={{ "data-row": row, "data-column": id }}
              label={label}
              value={rows[row]?.[id] ?? null}
              write={writeCell(row, id)}
              secret={field.personOnly}
              focusTarget={row === 0 && i === 0}
              onNext={nextCell}
            />
          ))}
        </fieldset>
      ))}
      {shown < most && (
        <SmallButton onClick={() => setAdded(shown + 1)}>{t.addRow}</SmallButton>
      )}
    </div>
  );
}

function Cell({
  at,
  label,
  value,
  write,
  secret,
  focusTarget,
  onNext,
}: {
  /** Which cell this is, for the panel to show it in the page. */
  at: { "data-row": number; "data-column": string };
  label: string;
  value: string | null;
  write: WriteAnswer<string>;
  secret?: boolean;
  focusTarget: boolean;
  onNext: (from: HTMLElement) => void;
}) {
  const labelId = useId();
  const answer = useAnswer<string>(value, write, asStored);
  return (
    <div {...at} className="flex flex-col gap-1">
      <span id={labelId} className="text-xs">
        {label}
      </span>
      <AnswerInput
        answer={answer}
        kind="text"
        labelledBy={labelId}
        secret={secret}
        focusTarget={focusTarget}
        onNext={onNext}
      />
    </div>
  );
}
