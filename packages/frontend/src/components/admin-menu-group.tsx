import { IconFlag, IconTemplate, IconUsers } from "@tabler/icons-react";
import { Link } from "react-router-dom";

import {
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu";
import { shellMessages } from "@/components/shell.messages";
import type { AdminSummary } from "@/api/admin";

/**
 * The account menu's Admin group: the way into `/admin/*` for the people on
 * the deployment's admin allowlist. The pages live outside any workspace, so
 * the account menu — the per-user, cross-workspace surface — carries them,
 * not the workspace sidebar.
 */
export function AdminMenuGroup({
  summary,
  onNavigate,
}: {
  summary: AdminSummary | undefined;
  onNavigate: () => void;
}) {
  const t = shellMessages();
  const items = [
    {
      to: "/admin/templates",
      icon: IconTemplate,
      label: t.account.templateReview,
      // The review page carries both the submission queue and the gallery's
      // reports, so its count is both.
      count: summary ? summary.templateReviews + summary.templateReports : 0,
    },
    {
      to: "/admin/reports",
      icon: IconFlag,
      label: t.account.reportedContent,
      count: summary?.contentReports ?? 0,
    },
    {
      to: "/admin/accounts",
      icon: IconUsers,
      label: t.account.accounts,
      count: 0,
    },
  ];

  return (
    <>
      <DropdownMenuSeparator />
      <DropdownMenuGroup>
        <DropdownMenuLabel className="text-muted-foreground text-xs">
          {t.account.admin}
        </DropdownMenuLabel>
        {items.map(({ to, icon: Icon, label, count }) => (
          <DropdownMenuItem key={to} asChild className="cursor-pointer">
            <Link to={to} onClick={onNavigate}>
              <Icon />
              <span className="truncate">{label}</span>
              {count > 0 && (
                <>
                  {/* A plain neutral number: the avatar dot on the trigger
                      already carries the one syrup accent for "waiting". */}
                  <span
                    aria-hidden
                    className="text-muted-foreground ml-auto text-xs font-medium tabular-nums"
                  >
                    {count > 99 ? "99+" : count}
                  </span>
                  <span className="sr-only">, {t.account.waiting(count)}</span>
                </>
              )}
            </Link>
          </DropdownMenuItem>
        ))}
      </DropdownMenuGroup>
    </>
  );
}
