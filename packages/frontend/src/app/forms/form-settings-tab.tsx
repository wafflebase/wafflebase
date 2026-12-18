import {
  useEffect,
  useId,
  useMemo,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { Link, useParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { CheckIcon, ChevronDownIcon } from "lucide-react";
import {
  IconChevronDown,
  IconCopy,
  IconExternalLink,
  IconFileSpreadsheet,
  IconSearch,
} from "@tabler/icons-react";
import type { FormDefinition, FormStatus } from "@wafflebase/core/forms";
import { Button } from "@/components/ui/button";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { fetchDocuments } from "@/api/documents";
import { formRespondUrl, setFormLiveSettings } from "@/api/forms";
import { userFacingError } from "@/api/http-error";
import { intlLocale } from "@/lib/i18n/format";
import { cn } from "@/lib/utils";
import {
  browserTimeZone,
  withLiveSettings,
  type FormLiveSettings,
} from "@/types/form-document";
import type { FormStore } from "./form-store";
import { LearnMoreLink } from "./form-glyphs";
import { formsMessages } from "./messages";

type FormSettingsTabProps = {
  definition: FormDefinition;
  store: FormStore;
  status: FormStatus | undefined;
  workspaceId: string | undefined;
  /** Defaults to the route's `:id`, the form document the builder opened. */
  documentId?: string;
  linking: boolean;
  onLink: (sheetId?: string) => void;
  onCopyLink: () => void;
  readOnly?: boolean;
};

function Section({
  title,
  action,
  children,
}: {
  title: string;
  /** Beside the heading (a Learn more link). */
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="flex flex-col gap-4 border-b py-8 first:pt-0 last:border-b-0">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 className="text-lg font-semibold">{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}

/**
 * When a setting reaches respondents: right away on the live form, or with
 * the next publish. Sits beside the setting's label, outside it, so the
 * control's name stays the setting's.
 */
function WhenBadge({ when }: { when: "now" | "publish" }) {
  const t = formsMessages().settings;
  return (
    <span
      title={when === "now" ? t.appliesNowHint : t.onPublishHint}
      data-when={when}
      className={cn(
        "inline-flex shrink-0 items-center rounded-sm border px-2 py-0.5 text-xs leading-4 font-medium whitespace-nowrap",
        when === "now"
          ? "border-transparent bg-selected text-selected-foreground"
          : "text-muted-foreground",
      )}
    >
      {when === "now" ? t.appliesNow : t.onPublish}
    </span>
  );
}

function SwitchField({
  checked,
  onCheckedChange,
  label,
  hint,
  disabled,
  badge,
}: {
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  label: string;
  hint?: string;
  disabled?: boolean;
  badge?: ReactNode;
}) {
  const id = useId();
  return (
    <div className="flex items-start gap-3">
      <Switch id={id} checked={checked} onCheckedChange={onCheckedChange} disabled={disabled} className="mt-0.5" />
      <div className="flex flex-col gap-0.5">
        <span className="flex flex-wrap items-center gap-2">
          <label htmlFor={id} className="text-sm font-medium">
            {label}
          </label>
          {badge}
        </span>
        {hint && <span className="text-xs text-muted-foreground">{hint}</span>}
      </div>
    </div>
  );
}

/** A field's label with its when-it-applies badge. */
function FieldLabel({ htmlFor, id, children, badge }: {
  htmlFor?: string;
  id?: string;
  children: string;
  badge: ReactNode;
}) {
  const LabelTag = htmlFor ? "label" : "span";
  return (
    <div className="mb-2 flex flex-wrap items-center gap-2">
      <LabelTag htmlFor={htmlFor} id={id} className="text-xs font-medium text-muted-foreground">
        {children}
      </LabelTag>
      {badge}
    </div>
  );
}

/** Zones for a runtime without `Intl.supportedValuesOf`, west to east. */
const FALLBACK_TIME_ZONES = [
  "Pacific/Honolulu",
  "America/Anchorage",
  "America/Los_Angeles",
  "America/Denver",
  "America/Chicago",
  "America/New_York",
  "America/Sao_Paulo",
  "Europe/London",
  "Europe/Paris",
  "Europe/Berlin",
  "Africa/Cairo",
  "Europe/Istanbul",
  "Europe/Moscow",
  "Asia/Dubai",
  "Asia/Kolkata",
  "Asia/Bangkok",
  "Asia/Jakarta",
  "Asia/Shanghai",
  "Asia/Singapore",
  "Asia/Taipei",
  "Asia/Seoul",
  "Asia/Tokyo",
  "Australia/Sydney",
  "Pacific/Auckland",
];

/**
 * Current names for zones V8 still reports by their old ICU names, from
 * `supportedValuesOf` and from the browser's own zone. Both spellings are
 * valid IANA ids; authors search for and expect to read the current one.
 */
const RENAMED_ZONES: Record<string, string> = {
  "America/Godthab": "America/Nuuk",
  "Asia/Calcutta": "Asia/Kolkata",
  "Asia/Katmandu": "Asia/Kathmandu",
  "Asia/Rangoon": "Asia/Yangon",
  "Asia/Saigon": "Asia/Ho_Chi_Minh",
  "Atlantic/Faeroe": "Atlantic/Faroe",
  "Europe/Kiev": "Europe/Kyiv",
  "Pacific/Enderbury": "Pacific/Kanton",
  "Pacific/Ponape": "Pacific/Pohnpei",
  "Pacific/Truk": "Pacific/Chuuk",
};

function currentZoneName(zone: string): string {
  return RENAMED_ZONES[zone] ?? zone;
}

/** `GMT+9`, `GMT-3:30`, or `GMT`; null where the runtime can't name it. */
function zoneOffsetName(zone: string): string | null {
  try {
    return (
      new Intl.DateTimeFormat("en-US", { timeZone: zone, timeZoneName: "shortOffset" })
        .formatToParts(new Date())
        .find((p) => p.type === "timeZoneName")?.value ?? null
    );
  } catch {
    return null;
  }
}

/** Minutes east of UTC from `GMT+5:30`; 0 for `GMT` or an unknown zone. */
function offsetMinutes(name: string | null): number {
  const m = name?.match(/^GMT([+-])(\d{1,2})(?::(\d{2}))?$/);
  if (!m) return 0;
  const minutes = Number(m[2]) * 60 + Number(m[3] ?? 0);
  return m[1] === "-" ? -minutes : minutes;
}

type ZoneEntry = { zone: string; label: string; offset: number };

/** `(GMT+9) Asia/Seoul`; the zone alone where the runtime can't name the offset. */
function zoneEntry(zone: string): ZoneEntry {
  const name = zone.replace(/_/g, " ");
  const offsetName = zoneOffsetName(zone);
  return {
    zone,
    label: offsetName ? `(${offsetName}) ${name}` : name,
    offset: offsetMinutes(offsetName),
  };
}

// Every IANA zone, labeled and sorted west to east, built on first open.
let allZones: ZoneEntry[] | null = null;
function allZoneEntries(): ZoneEntry[] {
  if (!allZones) {
    const supported = (
      Intl as { supportedValuesOf?: (key: string) => string[] }
    ).supportedValuesOf?.("timeZone");
    const zones = supported && supported.length > 0 ? supported : FALLBACK_TIME_ZONES;
    allZones = [...new Set(zones.map(currentZoneName))]
      .filter((zone) => zone !== "UTC")
      .map(zoneEntry)
      .sort((a, b) => a.offset - b.offset || a.zone.localeCompare(b.zone));
  }
  return allZones;
}

/**
 * The zones the picker lists: this device's first, then UTC, then every
 * other zone west to east. A saved zone the runtime doesn't list (an old
 * alias) still shows, last.
 */
function timeZoneOptions(browserZone: string | undefined, value: string): ZoneEntry[] {
  const utc = { zone: "UTC", label: formsMessages().settings.timeZoneUtc, offset: 0 };
  const rest = allZoneEntries();
  const device = browserZone ? currentZoneName(browserZone) : undefined;
  const pinned = device && device !== "UTC" ? [zoneEntry(device)] : [];
  const options = [...pinned, utc, ...rest.filter((e) => e.zone !== device)];
  const current = currentZoneName(value);
  if (!options.some((e) => e.zone === current)) options.push(zoneEntry(current));
  return options;
}

function timeZoneLabel(zone: string): string {
  return zone === "UTC"
    ? formsMessages().settings.timeZoneUtc
    : zoneEntry(currentZoneName(zone)).label;
}

/**
 * A searchable time zone picker: a Select-styled trigger opening a search
 * field over every IANA zone. Arrow keys move through the matches; Enter
 * picks.
 */
function TimeZoneCombobox({
  id,
  value,
  browserZone,
  onChange,
  disabled,
  describedBy,
}: {
  id: string;
  value: string;
  browserZone: string | undefined;
  onChange: (zone: string) => void;
  disabled?: boolean;
  describedBy?: string;
}) {
  const t = formsMessages().settings;
  const listId = useId();
  const current = currentZoneName(value);
  const device = browserZone ? currentZoneName(browserZone) : undefined;
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const options = useMemo(
    () => (open ? timeZoneOptions(browserZone, value) : []),
    [open, browserZone, value],
  );
  const trimmed = query.trim();
  const rows = useMemo(() => {
    const needle = trimmed.toLowerCase().replace(/_/g, " ");
    if (!needle) return options;
    return options.filter(
      (e) => e.label.toLowerCase().includes(needle) || e.zone.toLowerCase().includes(needle),
    );
  }, [options, trimmed]);
  const optionId = (i: number) => `${listId}-${i}`;
  const activeIndex = Math.min(active, rows.length - 1);

  useEffect(() => {
    if (!open || activeIndex < 0) return;
    document.getElementById(`${listId}-${activeIndex}`)?.scrollIntoView?.({ block: "nearest" });
  }, [open, activeIndex, listId]);

  const openChange = (next: boolean) => {
    setOpen(next);
    if (next) {
      setQuery("");
      const selected = timeZoneOptions(browserZone, value).findIndex((e) => e.zone === current);
      setActive(Math.max(0, selected));
    }
  };

  const pick = (zone: string) => {
    setOpen(false);
    if (zone !== current) onChange(zone);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (rows.length === 0) return;
      const step = e.key === "ArrowDown" ? 1 : -1;
      setActive((activeIndex + step + rows.length) % rows.length);
    } else if (e.key === "Enter") {
      e.preventDefault();
      const row = rows[activeIndex];
      if (row) pick(row.zone);
    }
  };

  return (
    <Popover open={open} onOpenChange={openChange}>
      <PopoverTrigger asChild>
        <button
          id={id}
          type="button"
          role="combobox"
          aria-expanded={open}
          aria-haspopup="listbox"
          aria-describedby={describedBy}
          disabled={disabled}
          className="border-input-border focus-visible:border-ring focus-visible:ring-ring/50 dark:bg-input/30 dark:hover:bg-input/50 flex h-9 w-full items-center justify-between gap-2 rounded-md border bg-transparent px-3 py-2 text-left text-sm whitespace-nowrap shadow-xs transition-[color,box-shadow] outline-none focus-visible:ring-[3px] disabled:cursor-not-allowed disabled:opacity-50 pointer-coarse:min-h-11 sm:w-80"
        >
          <span className="truncate">{timeZoneLabel(value)}</span>
          <ChevronDownIcon className="size-4 shrink-0 opacity-50" aria-hidden />
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        className="flex w-(--radix-popover-trigger-width) min-w-72 flex-col overflow-hidden p-0"
      >
        <div className="flex items-center gap-2 border-b px-3">
          <IconSearch size={16} className="shrink-0 text-muted-foreground" aria-hidden />
          <input
            role="combobox"
            aria-expanded={rows.length > 0}
            aria-controls={rows.length > 0 ? listId : undefined}
            aria-activedescendant={rows.length > 0 ? optionId(activeIndex) : undefined}
            aria-autocomplete="list"
            aria-label={t.timeZoneSearch}
            placeholder={t.timeZoneSearch}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActive(0);
            }}
            onKeyDown={onKeyDown}
            autoFocus
            className="caret-primary placeholder:text-muted-foreground h-10 w-full bg-transparent text-base outline-none md:pointer-fine:text-sm"
          />
        </div>
        {rows.length === 0 ? (
          <p className="px-4 py-6 text-center text-sm text-muted-foreground">
            {t.timeZoneNoMatch(trimmed)}
          </p>
        ) : (
          <ul
            id={listId}
            role="listbox"
            aria-label={t.timeZoneList}
            className="max-h-72 overflow-y-auto p-1"
          >
            {rows.map((row, i) => (
              <li
                key={row.zone}
                id={optionId(i)}
                role="option"
                aria-selected={row.zone === current}
                // Keep focus in the search field, where typing continues.
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => pick(row.zone)}
                onMouseMove={() => i !== activeIndex && setActive(i)}
                className={cn(
                  "relative flex min-h-8 cursor-default items-center gap-2 rounded-sm py-1.5 pr-8 pl-2 text-sm tabular-nums pointer-coarse:min-h-11",
                  i === activeIndex && "bg-accent text-accent-foreground",
                )}
              >
                <span className="min-w-0 flex-1 truncate">{row.label}</span>
                {row.zone === device && (
                  <span className="shrink-0 text-xs text-muted-foreground">{t.timeZoneDevice}</span>
                )}
                {row.zone === current && (
                  <CheckIcon className="absolute right-2 size-4" aria-hidden />
                )}
              </li>
            ))}
          </ul>
        )}
      </PopoverContent>
    </Popover>
  );
}

export function FormSettingsTab({
  definition,
  store,
  status,
  workspaceId,
  documentId: documentIdProp,
  linking,
  onLink,
  onCopyLink,
  readOnly,
}: FormSettingsTabProps) {
  const t = formsMessages().settings;
  const { settings } = definition;
  const closedId = useId();
  const confirmId = useId();
  const linkId = useId();
  const timeZoneId = useId();
  const timeZoneHintId = useId();
  const audienceId = useId();
  // Before the first publish, picking an existing sheet waits behind a
  // disclosure: publishing links a new one by itself.
  const [pickExisting, setPickExisting] = useState(false);
  const routeId = useParams().id;
  const documentId = documentIdProp ?? routeId;
  const queryClient = useQueryClient();
  const [chosenSheet, setChosenSheet] = useState<string>("");
  // The link tab the author opened "Change sheet…" for: relinking to a new
  // tab closes the picker by itself.
  const [changingFor, setChangingFor] = useState<string | null>(null);
  // A relink waiting for confirmation; `sheetId` undefined is a new sheet.
  const [relink, setRelink] = useState<{ sheetId?: string } | null>(null);
  // The closed message as it was when the field took focus, so blur only
  // writes the live form when it changed.
  const [closedAtFocus, setClosedAtFocus] = useState<string | null>(null);
  const publication = status?.publication ?? null;
  const live = !!publication && !!workspaceId && !!documentId;

  // Accepting, the closed message, notify and the time zone change the live
  // publication right away; the draft gets the same value so the next
  // publish keeps it.
  const liveMutation = useMutation({
    mutationFn: (vars: { patch: FormLiveSettings; publicId: string; done: string }) =>
      setFormLiveSettings(workspaceId!, documentId!, vars.patch),
    onSuccess: (next, vars) => {
      queryClient.setQueryData(["form-status", workspaceId, documentId], next);
      void queryClient.invalidateQueries({ queryKey: ["form-status", workspaceId, documentId] });
      // The builder caches the published definition forever (keyed by
      // version) to compare the draft against it. A live change doesn't bump
      // the version, so patch every cached copy, or the header would offer
      // "Publish changes" for a change that is already live.
      queryClient.setQueriesData<FormDefinition>(
        { queryKey: ["forms", "published", vars.publicId] },
        (published) => (published ? withLiveSettings(published, vars.patch) : published),
      );
      toast.success(vars.done);
    },
    onError: (err) => toast.error(userFacingError(err, t.acceptingFailed)),
  });
  const pendingKeys = liveMutation.isPending ? Object.keys(liveMutation.variables?.patch ?? {}) : [];
  const pending = (key: keyof FormLiveSettings) => pendingKeys.includes(key);

  /** Sends a live change when the form is published; the draft is the caller's. */
  const applyLive = (patch: FormLiveSettings, done: string) => {
    if (live && publication) liveMutation.mutate({ patch, publicId: publication.publicId, done });
  };

  const setAccepting = (accepting: boolean) => {
    store.setSettings({ accepting });
    applyLive(
      { accepting, closedMessage: settings.closedMessage },
      accepting ? t.acceptingOpened : t.acceptingClosed,
    );
  };

  const saveClosedMessage = (closedMessage: string) => {
    const before = closedAtFocus;
    setClosedAtFocus(null);
    if (readOnly || before === null || before === closedMessage) return;
    applyLive({ closedMessage }, t.closedMessageSaved);
  };

  const setNotify = (notify: boolean) => {
    store.setSettings({ notify });
    applyLive({ notify }, notify ? t.notifyOn : t.notifyOff);
  };

  const browserZone = useMemo(() => browserTimeZone(), []);
  const timeZone = settings.timeZone ?? browserZone ?? "UTC";
  const setTimeZone = (zone: string) => {
    store.setSettings({ timeZone: zone });
    applyLive({ timeZone: zone }, t.timeZoneSaved);
  };
  const linkedTab = status?.link?.tabId ?? null;
  const changing = !status?.link || (changingFor !== null && changingFor === linkedTab);
  // Accepting, the closed message, notify and the time zone apply to a live
  // form at once; before the first publish, everything waits for it.
  const responsesWhen = publication ? "now" : "publish";

  const requestLink = (sheetId?: string) => {
    if (status?.link) setRelink({ sheetId });
    else onLink(sheetId);
  };

  const { data: sheets = [] } = useQuery({
    queryKey: ["forms", "sheets", workspaceId],
    queryFn: async () =>
      (await fetchDocuments()).filter(
        (d) => d.type === "sheet" && d.workspaceId === workspaceId,
      ),
    enabled: !!workspaceId,
    staleTime: 60 * 1000,
  });

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto flex w-full max-w-2xl flex-col px-6 py-8 md:px-12">
        {/* What applies right away, then what waits for Publish, then the
            link and the sheet. */}
        <Section
          title={t.responses}
          action={
            <LearnMoreLink topic="publishing" label={t.learnMoreLabel}>
              {t.learnMore}
            </LearnMoreLink>
          }
        >
          <SwitchField
            checked={settings.accepting}
            onCheckedChange={setAccepting}
            label={t.accepting}
            hint={t.acceptingHint}
            disabled={readOnly || pending("accepting")}
            badge={<WhenBadge when={responsesWhen} />}
          />
          <div>
            <FieldLabel htmlFor={closedId} badge={<WhenBadge when={responsesWhen} />}>
              {t.closedMessage}
            </FieldLabel>
            <Textarea
              id={closedId}
              value={settings.closedMessage}
              placeholder={t.closedPlaceholder}
              readOnly={readOnly}
              onFocus={(e) => setClosedAtFocus(e.currentTarget.value)}
              onBlur={(e) => saveClosedMessage(e.currentTarget.value)}
              onChange={(e) => store.setSettings({ closedMessage: e.target.value })}
            />
          </div>
          <SwitchField
            checked={settings.notify ?? false}
            onCheckedChange={setNotify}
            label={t.notify}
            hint={t.notifyHint}
            disabled={readOnly || pending("notify")}
            badge={<WhenBadge when={responsesWhen} />}
          />
          <div>
            <FieldLabel htmlFor={timeZoneId} badge={<WhenBadge when={responsesWhen} />}>
              {t.timeZone}
            </FieldLabel>
            <TimeZoneCombobox
              id={timeZoneId}
              value={timeZone}
              browserZone={browserZone}
              onChange={setTimeZone}
              disabled={readOnly || pending("timeZone")}
              describedBy={timeZoneHintId}
            />
            <p id={timeZoneHintId} className="mt-2 text-xs text-muted-foreground">
              {t.timeZoneHint}
            </p>
          </div>
        </Section>

        <Section title={t.respondents}>
          <div>
            <FieldLabel id={audienceId} badge={<WhenBadge when="publish" />}>
              {t.audience}
            </FieldLabel>
            <RadioGroup
              aria-labelledby={audienceId}
              value={settings.audience}
              disabled={readOnly}
              onValueChange={(audience) =>
                store.setSettings({
                  audience: audience as FormDefinition["settings"]["audience"],
                  ...(audience === "link" ? { oneResponsePerMember: false } : {}),
                })
              }
              className="gap-3"
            >
              {(
                [
                  ["members", t.audienceMembers, t.audienceMembersHint],
                  ["link", t.audienceLink, t.audienceLinkHint],
                ] as const
              ).map(([value, label, hint]) => (
                <label key={value} className="flex cursor-pointer items-start gap-3">
                  <RadioGroupItem value={value} className="mt-0.5" />
                  <span className="flex flex-col gap-0.5">
                    <span className="text-sm font-medium">{label}</span>
                    <span className="text-xs text-muted-foreground">{hint}</span>
                  </span>
                </label>
              ))}
            </RadioGroup>
          </div>
          <SwitchField
            checked={settings.audience === "members" && settings.oneResponsePerMember}
            onCheckedChange={(oneResponsePerMember) => store.setSettings({ oneResponsePerMember })}
            label={t.onePerMember}
            hint={t.onePerMemberHint}
            disabled={readOnly || settings.audience !== "members"}
            badge={<WhenBadge when="publish" />}
          />
          <div>
            <FieldLabel htmlFor={confirmId} badge={<WhenBadge when="publish" />}>
              {t.confirmationMessage}
            </FieldLabel>
            <Textarea
              id={confirmId}
              value={settings.confirmationMessage}
              placeholder={t.confirmationPlaceholder}
              readOnly={readOnly}
              onChange={(e) => store.setSettings({ confirmationMessage: e.target.value })}
            />
          </div>
        </Section>

        <Section title={t.publishing}>
          {publication ? (
            <>
              <p className="text-sm text-muted-foreground">
                {t.publishedVersion(publication.version, new Date(publication.publishedAt).toLocaleString(intlLocale(), {
                  dateStyle: "medium",
                  timeStyle: "short",
                }))}
              </p>
              <div>
                <label htmlFor={linkId} className="mb-2 block text-xs font-medium text-muted-foreground">
                  {t.respondLink}
                </label>
                {/* Stacked on phones: beside two buttons the input shows a few
                    characters of the URL. */}
                <div className="flex flex-col gap-2 sm:flex-row">
                  <Input
                    id={linkId}
                    readOnly
                    value={formRespondUrl(publication.publicId)}
                    onFocus={(e) => e.currentTarget.select()}
                    className="font-mono"
                  />
                  <div className="flex gap-2">
                    <Button variant="outline" onClick={onCopyLink}>
                      <IconCopy aria-hidden />
                      {t.copy}
                    </Button>
                    <Button variant="ghost" asChild>
                      <a href={formRespondUrl(publication.publicId)} target="_blank" rel="noreferrer">
                        <IconExternalLink aria-hidden />
                        {t.openLink}
                      </a>
                    </Button>
                  </div>
                </div>
              </div>
            </>
          ) : (
            <p className="text-sm text-muted-foreground">{t.notPublished}</p>
          )}
        </Section>

        <Section title={t.sheet}>
          {status?.link ? (
            <div className="flex flex-wrap items-center gap-3">
              <IconFileSpreadsheet size={20} className="shrink-0 text-type-sheet" aria-hidden />
              <span className="text-sm">{t.sheetLinked(status.link.sheetTitle)}</span>
              <Button variant="outline" size="sm" asChild className="ml-auto">
                <Link
                  to={`/s/${encodeURIComponent(status.link.sheetId)}`}
                  target="_blank"
                  rel="noopener"
                >
                  <IconExternalLink aria-hidden />
                  {t.openInSheet}
                </Link>
              </Button>
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">
              {publication ? t.sheetNone : t.sheetOnPublish}
            </p>
          )}
          {/* Counts only once responses can arrive. */}
          {status && publication && (
            <p className="text-xs text-muted-foreground tabular-nums">
              {t.counts(status.counts.applied, status.counts.pending)}
            </p>
          )}
          {!readOnly && !changing && (
            <div>
              <Button variant="outline" onClick={() => setChangingFor(linkedTab)}>
                {t.changeSheet}
              </Button>
            </div>
          )}
          {!readOnly && changing && !publication && !status?.link && (
            <div>
              <Button
                variant="ghost"
                size="sm"
                className="-ml-2 text-muted-foreground"
                aria-expanded={pickExisting}
                onClick={() => setPickExisting((open) => !open)}
              >
                <IconChevronDown
                  aria-hidden
                  className={cn(
                    "transition-transform motion-reduce:transition-none",
                    !pickExisting && "-rotate-90",
                  )}
                />
                {t.useExistingSheet}
              </Button>
            </div>
          )}
          {!readOnly && changing && (publication || status?.link || pickExisting) && (
            <div className="flex flex-wrap items-center gap-2">
              {(publication || status?.link) && (
                <Button variant="outline" disabled={linking || !workspaceId} onClick={() => requestLink()}>
                  {linking ? t.linking : t.linkNewSheet}
                </Button>
              )}
              <Select value={chosenSheet} onValueChange={setChosenSheet}>
                <SelectTrigger className="w-56" aria-label={t.chooseSheet}>
                  <SelectValue placeholder={t.chooseSheetPlaceholder} />
                </SelectTrigger>
                <SelectContent>
                  {sheets.length === 0 ? (
                    <SelectItem value="__none__" disabled>
                      {t.noSheets}
                    </SelectItem>
                  ) : (
                    sheets.map((sheet) => (
                      <SelectItem key={sheet.id} value={sheet.id}>
                        {sheet.title}
                      </SelectItem>
                    ))
                  )}
                </SelectContent>
              </Select>
              <Button
                variant="outline"
                disabled={linking || !chosenSheet}
                onClick={() => requestLink(chosenSheet)}
              >
                {t.chooseSheet}
              </Button>
              {status?.link && (
                <Button variant="ghost" onClick={() => setChangingFor(null)}>
                  {t.cancel}
                </Button>
              )}
            </div>
          )}
        </Section>
        <AlertDialog open={relink !== null} onOpenChange={(open) => !open && setRelink(null)}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>{t.relinkTitle}</AlertDialogTitle>
              <AlertDialogDescription>
                {t.relinkBody(status?.link?.sheetTitle ?? "")}
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>{t.cancel}</AlertDialogCancel>
              <AlertDialogAction
                onClick={() => {
                  if (relink) onLink(relink.sheetId);
                  setRelink(null);
                }}
              >
                {t.relinkConfirm}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </div>
    </div>
  );
}
