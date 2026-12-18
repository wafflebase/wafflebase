import { useId, useMemo, useState, type ReactNode } from "react";
import { Link, useParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { IconCopy, IconExternalLink, IconFileSpreadsheet } from "@tabler/icons-react";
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { fetchDocuments } from "@/api/documents";
import { formRespondUrl, setFormAccepting } from "@/api/forms";
import { userFacingError } from "@/api/http-error";
import { intlLocale } from "@/lib/i18n/format";
import { browserTimeZone } from "@/types/form-document";
import type { FormStore } from "./form-store";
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

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-4 border-b py-8 first:pt-0 last:border-b-0">
      <h2 className="text-lg font-semibold">{title}</h2>
      {children}
    </section>
  );
}

function SwitchField({
  checked,
  onCheckedChange,
  label,
  hint,
  disabled,
}: {
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  label: string;
  hint?: string;
  disabled?: boolean;
}) {
  const id = useId();
  return (
    <div className="flex items-start gap-3">
      <Switch id={id} checked={checked} onCheckedChange={onCheckedChange} disabled={disabled} className="mt-0.5" />
      <div className="flex flex-col gap-0.5">
        <label htmlFor={id} className="text-sm font-medium">
          {label}
        </label>
        {hint && <span className="text-xs text-muted-foreground">{hint}</span>}
      </div>
    </div>
  );
}

/**
 * Zones offered for the Timestamp column, west to east. The form's own zone
 * and the browser's join the list when they are not in it.
 */
const COMMON_TIME_ZONES = [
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
] as const;

/** `(GMT+9) Asia/Seoul`; the zone alone where the runtime can't name the offset. */
function timeZoneLabel(zone: string): string {
  const name = zone.replace(/_/g, " ");
  try {
    const offset = new Intl.DateTimeFormat("en-US", {
      timeZone: zone,
      timeZoneName: "shortOffset",
    })
      .formatToParts(new Date())
      .find((p) => p.type === "timeZoneName")?.value;
    return offset ? `(${offset}) ${name}` : name;
  } catch {
    return name;
  }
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

  // Accepting and the closed message change the live publication right away;
  // the draft gets the same value (below) so the next publish keeps it.
  const liveMutation = useMutation({
    mutationFn: (vars: { accepting: boolean; closedMessage: string; announce: boolean }) =>
      setFormAccepting(workspaceId!, documentId!, vars.accepting, vars.closedMessage),
    onSuccess: (next, vars) => {
      queryClient.setQueryData(["form-status", workspaceId, documentId], next);
      void queryClient.invalidateQueries({ queryKey: ["form-status", workspaceId, documentId] });
      if (vars.announce) toast.success(vars.accepting ? t.acceptingOpened : t.acceptingClosed);
      else toast.success(t.closedMessageSaved);
    },
    onError: (err) => toast.error(userFacingError(err, t.acceptingFailed)),
  });

  const setAccepting = (accepting: boolean) => {
    store.setSettings({ accepting });
    if (live) {
      liveMutation.mutate({ accepting, closedMessage: settings.closedMessage, announce: true });
    }
  };

  const saveClosedMessage = (closedMessage: string) => {
    const before = closedAtFocus;
    setClosedAtFocus(null);
    if (!live || readOnly || before === null || before === closedMessage) return;
    liveMutation.mutate({ accepting: settings.accepting, closedMessage, announce: false });
  };

  const browserZone = useMemo(() => browserTimeZone(), []);
  const timeZone = settings.timeZone ?? browserZone ?? "UTC";
  const timeZones = useMemo(() => {
    const zones: string[] = [...COMMON_TIME_ZONES];
    for (const zone of [browserZone, timeZone]) {
      if (zone && zone !== "UTC" && !zones.includes(zone)) zones.push(zone);
    }
    return zones;
  }, [browserZone, timeZone]);
  const linkedTab = status?.link?.tabId ?? null;
  const changing = !status?.link || (changingFor !== null && changingFor === linkedTab);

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
          <p className="text-xs text-muted-foreground">
            {publication ? t.liveNotePublished : t.liveNote}
          </p>
        </Section>

        <Section title={t.responses}>
          <SwitchField
            checked={settings.accepting}
            onCheckedChange={setAccepting}
            label={t.accepting}
            hint={t.acceptingHint}
            disabled={readOnly || liveMutation.isPending}
          />
          <div>
            <label htmlFor={closedId} className="mb-2 block text-xs font-medium text-muted-foreground">
              {t.closedMessage}
            </label>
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
          <div>
            <label htmlFor={confirmId} className="mb-2 block text-xs font-medium text-muted-foreground">
              {t.confirmationMessage}
            </label>
            <Textarea
              id={confirmId}
              value={settings.confirmationMessage}
              placeholder={t.confirmationPlaceholder}
              readOnly={readOnly}
              onChange={(e) => store.setSettings({ confirmationMessage: e.target.value })}
            />
          </div>
          <SwitchField
            checked={settings.notify ?? false}
            onCheckedChange={(notify) => store.setSettings({ notify })}
            label={t.notify}
            hint={t.notifyHint}
            disabled={readOnly}
          />
        </Section>

        <Section title={t.audience}>
          <RadioGroup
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
          <SwitchField
            checked={settings.audience === "members" && settings.oneResponsePerMember}
            onCheckedChange={(oneResponsePerMember) => store.setSettings({ oneResponsePerMember })}
            label={t.onePerMember}
            hint={t.onePerMemberHint}
            disabled={readOnly || settings.audience !== "members"}
          />
        </Section>

        <Section title={t.sheet}>
          {status?.link ? (
            <div className="flex flex-wrap items-center gap-3">
              <IconFileSpreadsheet size={20} className="shrink-0 text-type-sheet" aria-hidden />
              <span className="text-sm">{t.sheetLinked(status.link.sheetTitle)}</span>
              <Button variant="outline" size="sm" asChild className="ml-auto">
                <Link to={`/s/${encodeURIComponent(status.link.sheetId)}`}>
                  <IconExternalLink aria-hidden />
                  {t.openInSheet}
                </Link>
              </Button>
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">{t.sheetNone}</p>
          )}
          {status && (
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
          {!readOnly && changing && (
            <div className="flex flex-wrap items-center gap-2">
              <Button variant="outline" disabled={linking || !workspaceId} onClick={() => requestLink()}>
                {linking ? t.linking : t.linkNewSheet}
              </Button>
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
          <div>
            <label htmlFor={timeZoneId} className="mb-2 block text-xs font-medium text-muted-foreground">
              {t.timeZone}
            </label>
            <Select
              value={timeZone}
              disabled={readOnly}
              onValueChange={(zone) => store.setSettings({ timeZone: zone })}
            >
              <SelectTrigger id={timeZoneId} className="w-full sm:w-72" aria-describedby={timeZoneHintId}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="UTC">{t.timeZoneUtc}</SelectItem>
                {timeZones.map((zone) => (
                  <SelectItem key={zone} value={zone}>
                    {timeZoneLabel(zone)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <p id={timeZoneHintId} className="mt-2 text-xs text-muted-foreground">
              {t.timeZoneHint}
            </p>
          </div>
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
