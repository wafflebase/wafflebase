import { useId, useState, type ReactNode } from "react";
import {
  IconAlertTriangle,
  IconCopy,
  IconExternalLink,
  IconShare,
  IconTable,
  IconUsers,
  IconWorld,
} from "@tabler/icons-react";
import { Link } from "react-router-dom";
import type { FormAudience } from "@wafflebase/core/forms";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { newTabProps } from "@/lib/new-tab";
import { formPublishMessages } from "./publish.messages";

export type SendFormInfo = {
  respondUrl: string;
  /** The form's respondent-facing title, for the native share sheet. */
  title: string;
  audience: FormAudience;
  accepting: boolean;
  /** The linked response sheet's title; null when none is linked. */
  sheetTitle: string | null;
  /** The linked response sheet's editor route; null when none is linked. */
  sheetHref: string | null;
};

/**
 * The phone's share sheet, offered only on a coarse pointer where the
 * browser has one: a desktop's `navigator.share` opens a small OS panel that
 * adds little over Copy.
 */
function canNativeShare(): boolean {
  return (
    typeof navigator !== "undefined" &&
    typeof navigator.share === "function" &&
    typeof window !== "undefined" &&
    !!window.matchMedia?.("(pointer: coarse)").matches
  );
}

async function nativeShare(url: string, title: string): Promise<void> {
  try {
    await navigator.share({ url, title });
  } catch (err) {
    // Dismissing the share sheet rejects with AbortError; nothing to report.
    if (err instanceof DOMException && err.name === "AbortError") return;
    throw err;
  }
}

/**
 * The Send popover's body: the form link with Copy and Open (and Share on a
 * phone), then who can answer (with Change, to Settings), whether the form
 * takes answers, and the sheet they land in (a link to it). A closed form
 * leads with a warning and Reopen as the popover's primary action, so a link
 * is never handed out for a form that turns respondents away without the
 * author seeing it. The popover
 * itself (trigger or anchor) belongs to the header, which decides where it
 * hangs on each viewport.
 */
export function SendFormPanel({
  info,
  onCopy,
  onReopen,
  reopening = false,
  onChangeAudience,
  titleId,
  renderTitle,
}: {
  info: SendFormInfo;
  onCopy: () => void;
  /** Opens the live form again; offered while it is closed. */
  onReopen?: () => void;
  reopening?: boolean;
  /** Takes the author to where the audience is set (the Settings tab). */
  onChangeAudience?: () => void;
  /** Lets the surrounding popover name itself after the heading. */
  titleId?: string;
  /** Draws the heading, e.g. as a sheet's accessible title. */
  renderTitle?: (text: string) => ReactNode;
}) {
  const t = formPublishMessages();
  const inputId = useId();
  const AudienceIcon = info.audience === "link" ? IconWorld : IconUsers;
  const [shareable] = useState(canNativeShare);
  return (
    <div className="flex flex-col gap-4">
      {renderTitle ? (
        renderTitle(t.sendTitle)
      ) : (
        <h2 id={titleId} className="text-base font-semibold">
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
              size="sm"
              className="-my-1 h-7 shrink-0 px-2 text-xs pointer-coarse:h-11"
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
            className="h-8 min-w-0 flex-1 text-xs pointer-coarse:text-base md:pointer-fine:text-xs"
          />
          <Button variant="outline" size="sm" onClick={onCopy}>
            <IconCopy aria-hidden />
            {t.copy}
          </Button>
          <Button variant="ghost" size="icon" className="size-8" asChild>
            <Link
              to={info.respondUrl}
              {...newTabProps()}
              aria-label={t.open}
              title={t.open}
            >
              <IconExternalLink aria-hidden />
            </Link>
          </Button>
        </div>
        {shareable && (
          <Button
            variant="outline"
            size="sm"
            className="h-11 self-stretch"
            onClick={() => {
              // A share sheet that will not open falls back to Copy.
              nativeShare(info.respondUrl, info.title).catch(onCopy);
            }}
          >
            <IconShare aria-hidden />
            {t.share}
          </Button>
        )}
      </div>
      <ul className="flex flex-col gap-2 text-xs text-muted-foreground">
        <li className="flex items-center gap-2">
          <AudienceIcon size={14} className="shrink-0" aria-hidden />
          <span className="min-w-0 flex-1">
            {info.audience === "link" ? t.audienceLink : t.audienceMembers}
          </span>
          {onChangeAudience && (
            <button
              type="button"
              onClick={onChangeAudience}
              aria-label={t.changeAudienceLabel}
              className="shrink-0 cursor-pointer rounded-sm font-medium text-foreground underline-offset-4 hover:underline focus-ring pointer-coarse:-my-3 pointer-coarse:py-3"
            >
              {t.changeAudience}
            </button>
          )}
        </li>
        {/* A closed form says so in the warning above instead. */}
        {info.accepting && (
          <li className="flex items-center gap-2">
            <span className="flex size-3.5 shrink-0 items-center justify-center" aria-hidden>
              <span className="size-2 rounded-full bg-success" />
            </span>
            <span className="text-foreground">{t.accepting}</span>
          </li>
        )}
        <li className="flex items-center gap-2">
          <IconTable size={14} className="shrink-0" aria-hidden />
          {info.sheetTitle && info.sheetHref ? (
            <Link
              to={info.sheetHref}
              {...newTabProps()}
              title={t.openSheet}
              className="min-w-0 truncate rounded-sm underline decoration-muted-foreground/40 underline-offset-4 hover:text-foreground hover:decoration-current focus-ring"
            >
              {t.savedToSheet(info.sheetTitle)}
            </Link>
          ) : (
            <span className="min-w-0 truncate">
              {info.sheetTitle ? t.savedToSheet(info.sheetTitle) : t.noSheet}
            </span>
          )}
        </li>
      </ul>
    </div>
  );
}
