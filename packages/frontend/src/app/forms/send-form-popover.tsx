import { useId, type ReactNode } from "react";
import {
  IconAlertTriangle,
  IconCopy,
  IconExternalLink,
  IconTable,
  IconUsers,
  IconWorld,
} from "@tabler/icons-react";
import type { FormAudience } from "@wafflebase/core/forms";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { formPublishMessages } from "./publish.messages";

export type SendFormInfo = {
  respondUrl: string;
  audience: FormAudience;
  accepting: boolean;
  /** The linked response sheet's title; null when none is linked. */
  sheetTitle: string | null;
};

/**
 * The Send popover's body: the form link with Copy and Open, then who can
 * answer, whether the form takes answers, and where they land. A closed form
 * leads with a warning and Reopen, so a link is never handed out for a form
 * that turns respondents away without the author seeing it. The popover
 * itself (trigger or anchor) belongs to the header, which decides where it
 * hangs on each viewport.
 */
export function SendFormPanel({
  info,
  onCopy,
  onReopen,
  reopening = false,
  titleId,
  renderTitle,
}: {
  info: SendFormInfo;
  onCopy: () => void;
  /** Opens the live form again; offered while it is closed. */
  onReopen?: () => void;
  reopening?: boolean;
  /** Lets the surrounding popover name itself after the heading. */
  titleId?: string;
  /** Draws the heading, e.g. as a sheet's accessible title. */
  renderTitle?: (text: string) => ReactNode;
}) {
  const t = formPublishMessages();
  const inputId = useId();
  const AudienceIcon = info.audience === "link" ? IconWorld : IconUsers;
  return (
    <div className="flex flex-col gap-4">
      {renderTitle ? (
        renderTitle(t.sendTitle)
      ) : (
        <h2 id={titleId} className="text-sm font-medium">
          {t.sendTitle}
        </h2>
      )}
      {!info.accepting && (
        <div
          role="status"
          className="flex items-start gap-2 rounded-md border border-warning/40 bg-warning/10 p-2.5 text-xs"
        >
          <IconAlertTriangle size={14} className="mt-px shrink-0 text-warning" aria-hidden />
          <span className="min-w-0 flex-1 leading-4">{t.closedWarning}</span>
          {onReopen && (
            <Button
              variant="outline"
              size="sm"
              className="-my-1 h-7 shrink-0 bg-background px-2 text-xs pointer-coarse:h-11"
              disabled={reopening}
              aria-busy={reopening || undefined}
              onClick={onReopen}
            >
              {reopening ? t.reopening : t.reopen}
            </Button>
          )}
        </div>
      )}
      <div className="flex flex-col gap-1.5">
        <label htmlFor={inputId} className="text-xs text-muted-foreground">
          {t.respondLink}
        </label>
        <div className="flex items-center gap-1.5">
          <Input
            id={inputId}
            readOnly
            value={info.respondUrl}
            onFocus={(event) => event.currentTarget.select()}
            className="h-8 min-w-0 flex-1 text-xs"
          />
          <Button variant="outline" size="sm" onClick={onCopy}>
            <IconCopy aria-hidden />
            {t.copy}
          </Button>
          <Button variant="ghost" size="icon" className="size-8" asChild>
            <a
              href={info.respondUrl}
              target="_blank"
              rel="noopener noreferrer"
              aria-label={t.open}
              title={t.open}
            >
              <IconExternalLink aria-hidden />
            </a>
          </Button>
        </div>
      </div>
      <ul className="flex flex-col gap-2 text-xs text-muted-foreground">
        <li className="flex items-center gap-2">
          <AudienceIcon size={14} className="shrink-0" aria-hidden />
          <span>{info.audience === "link" ? t.audienceLink : t.audienceMembers}</span>
        </li>
        {/* A closed form says so in the warning above instead. */}
        {info.accepting && (
          <li className="flex items-center gap-2">
            <span className="flex size-3.5 shrink-0 items-center justify-center" aria-hidden>
              <span className="size-2 rounded-full bg-primary" />
            </span>
            <span className="text-foreground">{t.accepting}</span>
          </li>
        )}
        <li className="flex items-center gap-2">
          <IconTable size={14} className="shrink-0" aria-hidden />
          <span className="min-w-0 truncate">
            {info.sheetTitle ? t.responsesTo(info.sheetTitle) : t.noSheet}
          </span>
        </li>
      </ul>
    </div>
  );
}
