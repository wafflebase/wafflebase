import { useId, type ReactNode } from "react";
import {
  IconCopy,
  IconExternalLink,
  IconTable,
  IconUsers,
  IconWorld,
} from "@tabler/icons-react";
import type { FormAudience } from "@wafflebase/core/forms";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { formPublishMessages } from "./publish.messages";

export type SendFormInfo = {
  respondUrl: string;
  audience: FormAudience;
  accepting: boolean;
  /** The linked response sheet's title; null when none is linked. */
  sheetTitle: string | null;
};

/**
 * The Send popover's body: the respond link with Copy and Open, then who can
 * answer, whether the form takes answers, and where they land. The popover
 * itself (trigger or anchor) belongs to the header, which decides where it
 * hangs on each viewport.
 */
export function SendFormPanel({
  info,
  onCopy,
  titleId,
  renderTitle,
}: {
  info: SendFormInfo;
  onCopy: () => void;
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
        <li className="flex items-center gap-2">
          <span className="flex size-3.5 shrink-0 items-center justify-center" aria-hidden>
            <span
              className={cn(
                "size-2 rounded-full",
                info.accepting ? "bg-primary" : "border border-muted-foreground",
              )}
            />
          </span>
          <span className={cn(info.accepting && "text-foreground")}>
            {info.accepting ? t.accepting : t.notAccepting}
          </span>
        </li>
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
