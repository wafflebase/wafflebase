import { useId, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { IconCopy, IconExternalLink, IconFileSpreadsheet } from "@tabler/icons-react";
import type { FormDefinition, FormStatus } from "@wafflebase/core/forms";
import { Button } from "@/components/ui/button";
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
import { formRespondUrl } from "@/api/forms";
import { intlLocale } from "@/lib/i18n/format";
import type { FormStore } from "./form-store";
import { formsMessages } from "./messages";

type FormSettingsTabProps = {
  definition: FormDefinition;
  store: FormStore;
  status: FormStatus | undefined;
  workspaceId: string | undefined;
  linking: boolean;
  onLink: (sheetId?: string) => void;
  onCopyLink: () => void;
  readOnly?: boolean;
};

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-4 border-b py-8 first:pt-0 last:border-b-0">
      <h2 className="text-base font-semibold">{title}</h2>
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

export function FormSettingsTab({
  definition,
  store,
  status,
  workspaceId,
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
  const [chosenSheet, setChosenSheet] = useState<string>("");
  const publication = status?.publication ?? null;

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
          <p className="text-xs text-muted-foreground">{t.liveNote}</p>
        </Section>

        <Section title={t.responses}>
          <SwitchField
            checked={settings.accepting}
            onCheckedChange={(accepting) => store.setSettings({ accepting })}
            label={t.accepting}
            hint={t.acceptingHint}
            disabled={readOnly}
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
          {!readOnly && (
            <div className="flex flex-wrap items-center gap-2">
              <Button variant="outline" disabled={linking || !workspaceId} onClick={() => onLink()}>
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
                onClick={() => onLink(chosenSheet)}
              >
                {t.chooseSheet}
              </Button>
            </div>
          )}
        </Section>
      </div>
    </div>
  );
}
