import type { OnboardingChecklist } from "@/api/onboarding-state";
import { workspaceDocumentsPath } from "@/app/workspaces/workspace-paths";
import { onboardingMessages } from "./messages";

export type ChecklistItem = {
  key: keyof OnboardingChecklist;
  label: string;
  href: string;
};

/**
 * The get-started rows for a workspace, in order. "Invite a teammate" is
 * for the workspace owner only — the one role that can create an invite
 * link — so a member sees three.
 */
export function checklistItems(
  workspaceSlug: string,
  isOwner: boolean,
): ChecklistItem[] {
  const t = onboardingMessages().items;
  return [
    {
      key: "createdDocument",
      label: t.createdDocument,
      href: workspaceDocumentsPath(workspaceSlug),
    },
    ...(isOwner
      ? [
          {
            key: "invitedTeammate" as const,
            label: t.invitedTeammate,
            href: `/w/${workspaceSlug}/settings#members`,
          },
        ]
      : []),
    {
      key: "sentMessage",
      label: t.sentMessage,
      href: `/w/${workspaceSlug}/chat`,
    },
    {
      key: "usedTemplate",
      label: t.usedTemplate,
      href: `/w/${workspaceSlug}/templates`,
    },
  ];
}
