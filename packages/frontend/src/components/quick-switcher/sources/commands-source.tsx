import { useContext, useMemo, type ComponentType } from "react";
import {
  IconKeyboard,
  IconLayoutSidebar,
  IconMoon,
  IconSettings,
  IconSun,
} from "@tabler/icons-react";
import { useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { formatCombo } from "@wafflebase/core/keymap";

import { createWorkspaceDocument } from "@/api/workspaces";
import { userFacingError } from "@/api/http-error";
import { CREATE_ITEMS } from "@/app/documents/create-items";
import { getDocumentPath } from "@/app/documents/document-list-utils";
import { TYPE_META } from "@/app/documents/document-type-meta";
import { ThemeProviderContext } from "@/components/theme-provider";
import { useOptionalSidebar } from "@/components/ui/sidebar";
import { shellShortcutsMessages } from "@/components/shell-shortcuts/messages";
import { SHELL_HELP_SHORTCUT } from "@/components/shell-shortcuts/catalog";
import { useShellShortcuts } from "@/components/shell-shortcuts/use-shell-shortcuts";
import type { SwitcherContext, SwitcherRow, SwitcherSection } from "../types";

const ICON = "size-4 shrink-0 text-muted-foreground";

interface Command {
  key: string;
  label: string;
  Icon: ComponentType<{ className?: string }>;
  /** The chord that does the same, shown at the row's end. */
  shortcut?: string;
  run: () => void;
}

/** Whether every word typed appears in the label, in any order. */
export function commandMatches(label: string, query: string): boolean {
  const haystack = label.toLocaleLowerCase();
  return query
    .toLocaleLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .every((word) => haystack.includes(word));
}

/**
 * A light command palette inside the switcher
 * (docs/design/keyboard-shortcuts.md): create a document, open settings,
 * toggle the sidebar or the theme, show the shortcut sheet. Commands appear
 * only once something is typed, so the empty switcher stays a list of
 * recents; each row shows the chord that does the same where one exists.
 */
export function useCommandsSource({
  workspaceId,
  workspaceRef,
  query,
}: SwitcherContext): SwitcherSection {
  const navigate = useNavigate();
  const sidebar = useOptionalSidebar();
  const shortcuts = useShellShortcuts();
  const { resolvedTheme, setTheme } = useContext(ThemeProviderContext);
  const trimmed = query.trim();

  const rows = useMemo(() => {
    if (!trimmed) return [];
    const t = shellShortcutsMessages().commands;
    const commands: Command[] = CREATE_ITEMS.map(({ type, title, label }) => ({
      key: `command-new-${type}`,
      label,
      Icon: TYPE_META[type].Icon,
      run: () => {
        createWorkspaceDocument(workspaceId, { title, type }).then(
          (doc) => navigate(getDocumentPath(doc)),
          (err) => toast.error(userFacingError(err, t.createFailed)),
        );
      },
    }));
    commands.push({
      key: "command-settings",
      label: t.settings,
      Icon: IconSettings,
      run: () => navigate(`/w/${workspaceRef}/settings`),
    });
    if (sidebar) {
      commands.push({
        key: "command-toggle-sidebar",
        label: t.toggleSidebar,
        Icon: IconLayoutSidebar,
        shortcut: sidebar.shortcut,
        run: sidebar.toggleSidebar,
      });
    }
    if (shortcuts) {
      commands.push({
        key: "command-shortcuts",
        label: t.shortcuts,
        Icon: IconKeyboard,
        shortcut: SHELL_HELP_SHORTCUT,
        run: shortcuts.open,
      });
    }
    const dark = resolvedTheme === "dark";
    commands.push({
      key: "command-theme",
      label: dark ? t.lightTheme : t.darkTheme,
      Icon: dark ? IconSun : IconMoon,
      run: () => setTheme(dark ? "light" : "dark"),
    });

    return commands
      .filter((c) => commandMatches(c.label, trimmed))
      .map<SwitcherRow>(({ key, label, Icon, shortcut, run }) => ({
        key,
        label,
        render: () => (
          <>
            <Icon aria-hidden className={ICON} />
            <span className="min-w-0 flex-1 truncate">{label}</span>
            {shortcut && (
              <kbd
                aria-hidden
                className="shrink-0 rounded border bg-muted px-1 font-sans text-xs text-muted-foreground pointer-coarse:hidden"
              >
                {formatCombo(shortcut)}
              </kbd>
            )}
          </>
        ),
        onPick: run,
      }));
  }, [
    trimmed,
    workspaceId,
    workspaceRef,
    navigate,
    sidebar,
    shortcuts,
    resolvedTheme,
    setTheme,
  ]);

  return {
    id: "commands",
    heading: shellShortcutsMessages().commands.heading,
    rows,
  };
}
