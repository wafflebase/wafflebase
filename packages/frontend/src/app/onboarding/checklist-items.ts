import type { OnboardingChecklist } from "@/api/onboarding-state";
import { workspaceDocumentsPath } from "@/app/workspaces/workspace-paths";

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
  return [
    {
      key: "createdDocument",
      label: "Create a document",
      href: workspaceDocumentsPath(workspaceSlug),
    },
    ...(isOwner
      ? [
          {
            key: "invitedTeammate" as const,
            label: "Invite a teammate",
            href: `/w/${workspaceSlug}/settings#members`,
          },
        ]
      : []),
    {
      key: "sentMessage",
      label: "Send a message",
      href: `/w/${workspaceSlug}/chat`,
    },
    {
      key: "usedTemplate",
      label: "Try a template",
      href: `/w/${workspaceSlug}/templates`,
    },
  ];
}
