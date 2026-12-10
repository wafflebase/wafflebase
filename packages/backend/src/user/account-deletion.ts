/** A workspace as the account-deletion plan names it to the user. */
export type WorkspaceRef = { id: string; name: string; slug: string };

/** One of the user's memberships, with everybody else in that workspace. */
export type MembershipForPlan = {
  role: string;
  workspace: WorkspaceRef & {
    members: Array<{ userId: number; role: string; user: { kind: string } }>;
  };
};

/**
 * What deleting an account does to each workspace the user is in.
 *
 * - `deleteWorkspaces`: nobody else (no other person) is in it, so it goes
 *   with the account, documents and all.
 * - `leaveWorkspaces`: other people stay, and at least one of them is an
 *   owner (or the user is not one), so the user just leaves it — the same
 *   teardown as leaving or being removed.
 * - `blockingWorkspaces`: the user is its only owner and other people are
 *   members. Deleting the account would leave them in a workspace nobody can
 *   manage, and destroying it would take their work with it, so deletion is
 *   refused until the user adds another owner or removes the others.
 */
export type AccountDeletionPlan = {
  deleteWorkspaces: WorkspaceRef[];
  leaveWorkspaces: WorkspaceRef[];
  blockingWorkspaces: WorkspaceRef[];
};

/**
 * Sorts the user's memberships into the three outcomes above.
 *
 * Bots never count as "somebody else". A bot is driven only by an agent host
 * and cannot manage anything, so a workspace whose only other members are
 * bots is a workspace only this user is in.
 */
export function planAccountDeletion(
  userId: number,
  memberships: MembershipForPlan[],
): AccountDeletionPlan {
  const plan: AccountDeletionPlan = {
    deleteWorkspaces: [],
    leaveWorkspaces: [],
    blockingWorkspaces: [],
  };
  for (const { role, workspace } of memberships) {
    const ref = {
      id: workspace.id,
      name: workspace.name,
      slug: workspace.slug,
    };
    const others = workspace.members.filter(
      (m) => m.userId !== userId && m.user.kind !== 'bot',
    );
    if (others.length === 0) {
      plan.deleteWorkspaces.push(ref);
    } else if (role === 'owner' && !others.some((m) => m.role === 'owner')) {
      plan.blockingWorkspaces.push(ref);
    } else {
      plan.leaveWorkspaces.push(ref);
    }
  }
  const byName = (a: WorkspaceRef, b: WorkspaceRef) =>
    a.name.localeCompare(b.name);
  plan.deleteWorkspaces.sort(byName);
  plan.leaveWorkspaces.sort(byName);
  plan.blockingWorkspaces.sort(byName);
  return plan;
}

/**
 * Whether the typed confirmation matches the account's email address.
 * Case and surrounding whitespace are forgiven: the point is that the
 * user read which account they are deleting, not that they typed it
 * byte for byte.
 */
export function confirmationMatches(
  confirmation: string,
  email: string,
): boolean {
  return confirmation.trim().toLowerCase() === email.trim().toLowerCase();
}
