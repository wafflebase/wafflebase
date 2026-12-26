import {
  Suspense,
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type ComponentProps,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import {
  IconArrowBackUp,
  IconBold,
  IconChevronDown,
  IconChevronRight,
  IconItalic,
} from "@tabler/icons-react";
import type {
  ChartOptionRules,
  ChartPatch,
  ChartTextOptions,
} from "@wafflebase/sheets";
import { isImeKeyEvent } from "@wafflebase/core/keymap";
import { ColorPickerGrid } from "@/components/color-picker-grid";
import { TEXT_COLORS } from "@/components/formatting-colors";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { Toggle } from "@/components/ui/toggle";
import { lazyWithRetry } from "@/lib/lazy-with-retry";
import { cn } from "@/lib/utils";
import { chartMessages } from "../chart.messages";
import { focusSection } from "./focus-section";
import { maxLength, numberRange, TEXT_RULES } from "./option-rules";

const ChartFontPicker = lazyWithRetry(() => import("./font-picker"));

const CONTROL = "w-36 shrink-0";

/** A label beside its control, and a way back to automatic once it is set. */
function Row({
  id,
  isWrapper = false,
  label,
  onReset,
  error,
  children,
}: {
  /** Of the control, or of what is around one that takes no id. */
  id: string;
  isWrapper?: boolean;
  label: string;
  onReset?: () => void;
  error?: ReactNode;
  children: ReactNode;
}) {
  const t = chartMessages().editor;
  return (
    <div>
      <div className="flex items-center gap-1">
        <Label
          asChild={isWrapper}
          htmlFor={isWrapper ? undefined : id}
          className="min-w-0 flex-1 pr-1 text-sm font-normal"
        >
          {isWrapper ? <span>{label}</span> : label}
        </Label>
        {children}
        <span className="flex w-7 shrink-0 justify-center pointer-coarse:w-11">
          {onReset && (
            <Button
              type="button"
              variant="ghost"
              className="size-7 p-0 text-muted-foreground has-[>svg]:px-0 pointer-coarse:size-11"
              aria-label={t.resetField(label)}
              title={t.resetField(label)}
              onClick={(event) => {
                onReset();
                // The button goes away with the value. Only for the keyboard:
                // on a phone, focus would bring up the keyboard.
                if (event.detail !== 0) return;
                const control = document.getElementById(id);
                (isWrapper ? control?.querySelector("button") : control)?.focus();
              }}
            >
              <IconArrowBackUp size={14} />
            </Button>
          )}
        </span>
      </div>
      {error}
    </div>
  );
}

/**
 * Text that is written on blur or Enter rather than at every key, so that one
 * edit is one undo step and what others write does not land in the middle of
 * it. Escape drops it. What is not valid stays in the field with the reason,
 * and is written as soon as it becomes valid.
 */
function useDraft({
  value,
  check,
  onCommit,
}: {
  value: string;
  check?: (text: string) => string | undefined;
  onCommit: (text: string) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const [isRefused, setIsRefused] = useState(false);
  const focused = useRef(false);
  const problem = draft === null ? undefined : check?.(draft);

  const settle = () => {
    if (draft === null) return;
    if (problem) {
      setIsRefused(true);
      return;
    }
    setDraft(null);
    setIsRefused(false);
    if (draft !== value) onCommit(draft);
  };
  const latest = useRef(settle);
  useEffect(() => {
    latest.current = settle;
  });

  useEffect(() => {
    if (!problem && !focused.current) latest.current();
  }, [problem]);
  // A field that goes away with its section or its chart gets no blur.
  useEffect(() => () => latest.current(), []);

  return {
    error: isRefused ? problem : undefined,
    input: {
      value: draft ?? value,
      onChange: (event: { target: { value: string } }) =>
        setDraft(event.target.value),
      onFocus: () => {
        focused.current = true;
      },
      onBlur: () => {
        focused.current = false;
        settle();
      },
      onKeyDown: (event: KeyboardEvent) => {
        // Enter also ends a syllable of an input method.
        if (isImeKeyEvent(event.nativeEvent)) return;
        if (event.key === "Enter" && !event.shiftKey) {
          event.preventDefault();
          settle();
        } else if (event.key === "Escape" && draft !== null) {
          event.preventDefault();
          event.stopPropagation();
          setDraft(null);
          setIsRefused(false);
        }
      },
    },
  };
}

export function FieldError({ id, children }: { id?: string; children: ReactNode }) {
  return (
    <p id={id} role="alert" className="mt-1 text-xs text-destructive">
      {children}
    </p>
  );
}

export function Hint({ children }: { children: ReactNode }) {
  return <p className="text-xs text-muted-foreground">{children}</p>;
}

/** Text over the whole width, under its label. */
export function TextField({
  label,
  value,
  rule,
  placeholder,
  multiline,
  check,
  onChange,
}: {
  label: string;
  value: string | undefined;
  rule?: ChartOptionRules[string];
  placeholder?: string;
  multiline?: boolean;
  check?: (text: string) => string | undefined;
  onChange: (text: string | null) => void;
}) {
  const id = useId();
  const { input, error } = useDraft({
    value: value ?? "",
    check,
    onCommit: (text) => onChange(text === "" ? null : text),
  });
  const props = {
    id,
    placeholder,
    maxLength: rule && maxLength(rule),
    "aria-invalid": error ? true : undefined,
    "aria-describedby": error ? `${id}-error` : undefined,
    ...input,
  };
  return (
    <div className="space-y-2">
      <Label htmlFor={id}>{label}</Label>
      {multiline ? <Textarea rows={2} {...props} /> : <Input {...props} />}
      {error && <FieldError id={`${id}-error`}>{error}</FieldError>}
    </div>
  );
}

/** A decimal number, with or without commas between its thousands. */
function parseNumber(text: string): number {
  const plain = /^\s*[-+]?\d{1,3}(,\d{3})+(\.\d*)?\s*$/.test(text)
    ? text.replace(/,/g, "")
    : text;
  return /^\s*[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?\s*$/i.test(plain)
    ? Number(plain)
    : NaN;
}

export function NumberField({
  label,
  value,
  rule,
  check,
  onChange,
}: {
  label: string;
  value: number | undefined;
  rule: ChartOptionRules[string];
  /** What is wrong with a number that `rule` allows. */
  check?: (value: number) => string | undefined;
  onChange: (value: number | null) => void;
}) {
  const id = useId();
  const t = chartMessages().editor;
  const { min, max, integer } = numberRange(rule);
  const { input, error } = useDraft({
    value: value === undefined ? "" : String(value),
    check: (text) => {
      if (text.trim() === "") return undefined;
      const number = parseNumber(text);
      if (!Number.isFinite(number)) return t.notANumber;
      if (integer && !Number.isInteger(number)) return t.notWhole;
      if (min !== undefined && max !== undefined) {
        if (number < min || number > max) return t.between(min, max);
      } else if (min !== undefined && number < min) {
        return t.atLeast(min);
      }
      return check?.(number);
    },
    onCommit: (text) => {
      const next = text.trim() === "" ? null : parseNumber(text);
      if (next !== (value ?? null)) onChange(next);
    },
  });
  // Others may have written it, or the field it is compared with.
  const stored = value === undefined ? undefined : check?.(value);
  const shown = error ?? (input.value === String(value) ? stored : undefined);
  return (
    <Row
      id={id}
      label={label}
      onReset={value === undefined ? undefined : () => onChange(null)}
      error={shown && <FieldError id={`${id}-error`}>{shown}</FieldError>}
    >
      <Input
        id={id}
        className={CONTROL}
        placeholder={t.auto}
        // The number pads of phones have no minus sign.
        inputMode={
          min === undefined || min < 0 ? "text" : integer ? "numeric" : "decimal"
        }
        autoComplete="off"
        aria-invalid={shown ? true : undefined}
        aria-describedby={shown ? `${id}-error` : undefined}
        {...input}
      />
    </Row>
  );
}

/** Radix takes no empty value for an item. */
const AUTO = "__auto__";

export function SelectField<T extends string>({
  label,
  ariaLabel,
  value,
  options,
  auto,
  placeholder,
  disabled,
  stacked,
  onChange,
}: {
  label: string;
  /** When the label alone does not tell it from others. */
  ariaLabel?: string;
  value: T | undefined;
  options: readonly { value: T; label: ReactNode }[];
  /** Name of the choice that unsets it; without one it cannot be unset. */
  auto?: string;
  placeholder?: string;
  disabled?: boolean;
  /** Over the whole width, under its label. */
  stacked?: boolean;
  onChange: (value: T | null) => void;
}) {
  const id = useId();
  const select = (
    <Select
      value={value ?? (auto === undefined ? "" : AUTO)}
      disabled={disabled}
      onValueChange={(next) => {
        // Radix reports "" when the chosen item goes away.
        if (next !== "") onChange(next === AUTO ? null : (next as T));
      }}
    >
      <SelectTrigger
        id={id}
        aria-label={ariaLabel}
        className={stacked ? "w-full" : cn(CONTROL, "[&>span]:truncate")}
      >
        <SelectValue placeholder={placeholder} />
      </SelectTrigger>
      <SelectContent>
        {auto !== undefined && <SelectItem value={AUTO}>{auto}</SelectItem>}
        {options.map((option) => (
          <SelectItem key={option.value} value={option.value}>
            {option.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
  return stacked ? (
    <div className="space-y-2">
      <Label htmlFor={id}>{label}</Label>
      {select}
    </div>
  ) : (
    <Row id={id} label={label}>
      {select}
    </Row>
  );
}

export function CheckField({
  label,
  ariaLabel,
  checked,
  disabled,
  onReset,
  onChange,
}: {
  label: string;
  ariaLabel?: string;
  checked: boolean;
  disabled?: boolean;
  onReset?: () => void;
  onChange: (checked: boolean) => void;
}) {
  const id = useId();
  const t = chartMessages().editor;
  return (
    <div className="flex min-h-7 items-center gap-2 pointer-coarse:min-h-11">
      <Checkbox
        id={id}
        aria-label={ariaLabel}
        checked={checked}
        disabled={disabled}
        onCheckedChange={(next) => onChange(next === true)}
      />
      <Label
        htmlFor={id}
        className="min-w-0 flex-1 self-stretch text-sm font-normal"
      >
        {label}
      </Label>
      {onReset && (
        <Button
          type="button"
          variant="ghost"
          className="size-7 p-0 text-muted-foreground has-[>svg]:px-0 pointer-coarse:size-11"
          aria-label={t.resetField(label)}
          title={t.resetField(label)}
          onClick={(event) => {
            onReset();
            if (event.detail === 0) document.getElementById(id)?.focus();
          }}
        >
          <IconArrowBackUp size={14} />
        </Button>
      )}
    </div>
  );
}

export function ColorField({
  label,
  value,
  shown,
  onChange,
}: {
  label: string;
  value: string | undefined;
  /** Any CSS color: what it looks like while it is automatic. */
  shown?: string;
  onChange: (color: string | null) => void;
}) {
  const id = useId();
  const t = chartMessages().editor;
  const [open, setOpen] = useState(false);
  /** A color picked in the dialog of the system and not written yet. */
  const [custom, setCustom] = useState<string | null>(null);

  const finish = (color: string | null) => {
    setCustom(null);
    setOpen(false);
    if (color !== (value ?? null)) onChange(color);
  };
  const commit = useRef(finish);
  useEffect(() => {
    commit.current = finish;
  });
  // React's `onChange` follows every move of the pointer in that dialog; the
  // `change` of the browser comes once, when it closes.
  const customRef = useCallback((input: HTMLInputElement | null) => {
    if (!input) return;
    const onDone = () => commit.current(input.value);
    input.addEventListener("change", onDone);
    return () => input.removeEventListener("change", onDone);
  }, []);

  const swatch = custom ?? value ?? shown;
  return (
    <Row
      id={id}
      label={label}
      onReset={value === undefined ? undefined : () => onChange(null)}
    >
      <Popover
        modal
        open={open}
        onOpenChange={(next) => {
          if (next || custom === null) setOpen(next);
          else finish(custom);
        }}
      >
        <PopoverTrigger asChild>
          <button
            id={id}
            type="button"
            aria-label={t.colorOf(label, value?.toUpperCase() ?? t.auto)}
            className={cn(
              CONTROL,
              "border-input-border focus-visible:border-ring focus-visible:ring-ring/50 dark:bg-input/30 flex h-9 cursor-pointer items-center gap-2 rounded-md border bg-transparent px-3 text-sm shadow-xs outline-none focus-visible:ring-[3px] pointer-coarse:min-h-11",
            )}
          >
            {swatch && (
              <span
                className="size-4 shrink-0 rounded-sm border"
                style={{ backgroundColor: swatch }}
              />
            )}
            <span className={cn("truncate", !value && !custom && "text-muted-foreground")}>
              {(custom ?? value)?.toUpperCase() ?? t.auto}
            </span>
          </button>
        </PopoverTrigger>
        <PopoverContent align="end" className="w-auto p-2">
          <ColorPickerGrid
            colors={[...TEXT_COLORS]}
            colorKind={label}
            onSelect={(color) => finish(color.toLowerCase())}
            onReset={() => finish(null)}
            noneLabel={t.auto}
          />
          <label className="mt-2 flex items-center justify-between gap-2 border-t pt-2 text-xs text-muted-foreground">
            {t.customColor}
            <input
              ref={customRef}
              type="color"
              value={custom ?? value ?? "#000000"}
              onChange={(event) => setCustom(event.target.value)}
              className="h-7 w-16 cursor-pointer rounded border bg-transparent pointer-coarse:h-11"
            />
          </label>
        </PopoverContent>
      </Popover>
    </Row>
  );
}

/** Font, size, color and style of the text of one part. */
export function TextFields({
  value,
  inherited,
  onChange,
}: {
  value: ChartTextOptions | undefined;
  /** The text of the whole chart, which that of its parts follows. */
  inherited?: ChartTextOptions;
  onChange: (patch: ChartPatch<ChartTextOptions>) => void;
}) {
  const t = chartMessages().editor;
  const fontId = useId();
  const style = (field: "bold" | "italic") => {
    const automatic = inherited?.[field] ?? false;
    return {
      pressed: value?.[field] ?? automatic,
      onPressedChange: (next: boolean) =>
        onChange({ [field]: next === automatic ? null : next }),
    };
  };
  return (
    <Group title={t.text}>
      <Row
        id={fontId}
        isWrapper
        label={t.font}
        onReset={
          value?.font === undefined ? undefined : () => onChange({ font: null })
        }
      >
        <span
          id={fontId}
          className={cn(
            CONTROL,
            "flex [&>button]:h-9 [&>button]:w-full [&>button]:border [&>button]:border-input-border [&>button]:px-3 [&>button]:text-sm [&>button]:shadow-xs pointer-coarse:[&>button]:min-h-11 dark:[&>button]:bg-input/30",
            // The picker shows a name in its own font, which "Auto" is not.
            !value?.font &&
              "text-muted-foreground [&>button>span]:font-sans!",
          )}
        >
          <Suspense
            fallback={
              <span className="px-2 text-xs text-muted-foreground">
                {value?.font ?? t.auto}
              </span>
            }
          >
            <ChartFontPicker
              value={value?.font}
              auto={t.auto}
              onChange={(font) => onChange({ font })}
            />
          </Suspense>
        </span>
      </Row>
      <NumberField
        label={t.fontSize}
        value={value?.size}
        rule={TEXT_RULES.size}
        onChange={(size) => onChange({ size })}
      />
      <ColorField
        label={t.textColor}
        value={value?.color}
        onChange={(color) => onChange({ color })}
      />
      <div className="flex gap-1">
        <Toggle
          size="sm"
          aria-label={t.bold}
          {...style("bold")}
        >
          <IconBold />
        </Toggle>
        <Toggle
          size="sm"
          aria-label={t.italic}
          {...style("italic")}
        >
          <IconItalic />
        </Toggle>
      </div>
    </Group>
  );
}

/** Fields that belong together inside a section, under a small heading. */
export function Group({
  title,
  children,
  ...props
}: { title: string } & ComponentProps<"div">) {
  const id = useId();
  return (
    <div
      role="group"
      aria-labelledby={id}
      className="space-y-2 border-t pt-3"
      {...props}
    >
      <p id={id} className="text-xs font-medium text-muted-foreground">
        {title}
      </p>
      {children}
    </div>
  );
}

/** A collapsible part of the Customize tab. */
export function Section({
  name,
  title,
  open,
  onToggle,
  children,
}: {
  /** What `[data-chart-section]` finds it by. */
  name: string;
  title: string;
  open: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  const id = useId();
  const Chevron = open ? IconChevronDown : IconChevronRight;
  return (
    <section data-chart-section={name} className="border-b">
      <h3>
        <button
          type="button"
          id={`${id}-title`}
          aria-expanded={open}
          aria-controls={open ? id : undefined}
          onClick={onToggle}
          className="focus-visible:ring-ring/50 flex min-h-10 w-full cursor-pointer items-center gap-2 px-4 text-left text-sm font-medium outline-none hover:bg-muted focus-visible:ring-[3px] focus-visible:ring-inset pointer-coarse:min-h-11"
        >
          <Chevron size={14} className="shrink-0 text-muted-foreground" />
          {title}
        </button>
      </h3>
      {open && (
        <div
          id={id}
          role="region"
          aria-labelledby={`${id}-title`}
          className="space-y-3 px-4 pt-1 pb-4"
        >
          {children}
        </div>
      )}
    </section>
  );
}

/** Puts a section, or one axis or series of it, back to automatic. */
export function ResetButton({
  patch,
  label,
  onReset,
}: {
  patch: Record<string, unknown> | undefined;
  label: string;
  onReset: () => void;
}) {
  if (!patch) return null;
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      onClick={(event) => {
        focusSection(event);
        onReset();
      }}
    >
      <IconArrowBackUp size={14} />
      {label}
    </Button>
  );
}
