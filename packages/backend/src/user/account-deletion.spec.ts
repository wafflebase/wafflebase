import {
  confirmationMatches,
  MembershipForPlan,
  planAccountDeletion,
} from './account-deletion';

const ME = 1;

function membership(
  name: string,
  role: string,
  others: Array<{ userId: number; role: string; kind?: string }>,
): MembershipForPlan {
  return {
    role,
    workspace: {
      id: `ws-${name}`,
      name,
      slug: name.toLowerCase(),
      members: [
        { userId: ME, role, user: { kind: 'person' } },
        ...others.map((o) => ({
          userId: o.userId,
          role: o.role,
          user: { kind: o.kind ?? 'person' },
        })),
      ],
    },
  };
}

const ids = (refs: Array<{ id: string }>) => refs.map((r) => r.id);

describe('planAccountDeletion', () => {
  it('deletes a workspace nobody else is in', () => {
    const plan = planAccountDeletion(ME, [membership('Solo', 'owner', [])]);
    expect(ids(plan.deleteWorkspaces)).toEqual(['ws-Solo']);
    expect(plan.leaveWorkspaces).toEqual([]);
    expect(plan.blockingWorkspaces).toEqual([]);
  });

  it('does not count bots as somebody else', () => {
    const plan = planAccountDeletion(ME, [
      membership('Bots', 'owner', [{ userId: 9, role: 'member', kind: 'bot' }]),
    ]);
    expect(ids(plan.deleteWorkspaces)).toEqual(['ws-Bots']);
  });

  it('blocks on a workspace the user solely owns with other members', () => {
    const plan = planAccountDeletion(ME, [
      membership('Team', 'owner', [{ userId: 2, role: 'member' }]),
    ]);
    expect(ids(plan.blockingWorkspaces)).toEqual(['ws-Team']);
    expect(plan.deleteWorkspaces).toEqual([]);
    expect(plan.leaveWorkspaces).toEqual([]);
  });

  it('leaves a workspace that has another owner', () => {
    const plan = planAccountDeletion(ME, [
      membership('Shared', 'owner', [{ userId: 2, role: 'owner' }]),
    ]);
    expect(ids(plan.leaveWorkspaces)).toEqual(['ws-Shared']);
  });

  it('leaves a workspace the user is only a member of', () => {
    const plan = planAccountDeletion(ME, [
      membership('Theirs', 'member', [{ userId: 2, role: 'owner' }]),
    ]);
    expect(ids(plan.leaveWorkspaces)).toEqual(['ws-Theirs']);
  });

  it('leaves an ownerless workspace the user is a member of', () => {
    // A migrated workspace waits ownerless for its claimer; a plain member
    // leaving it takes nothing anybody could manage away from them.
    const plan = planAccountDeletion(ME, [
      membership('Claim', 'member', [{ userId: 2, role: 'member' }]),
    ]);
    expect(ids(plan.leaveWorkspaces)).toEqual(['ws-Claim']);
  });

  it('a bot co-owner does not unblock a solely owned workspace', () => {
    const plan = planAccountDeletion(ME, [
      membership('Team', 'owner', [
        { userId: 2, role: 'member' },
        { userId: 9, role: 'owner', kind: 'bot' },
      ]),
    ]);
    expect(ids(plan.blockingWorkspaces)).toEqual(['ws-Team']);
  });

  it('sorts every outcome across many memberships by name', () => {
    const plan = planAccountDeletion(ME, [
      membership('b-solo', 'owner', []),
      membership('a-solo', 'owner', []),
      membership('team', 'owner', [{ userId: 2, role: 'member' }]),
      membership('theirs', 'member', [{ userId: 3, role: 'owner' }]),
    ]);
    expect(ids(plan.deleteWorkspaces)).toEqual(['ws-a-solo', 'ws-b-solo']);
    expect(ids(plan.blockingWorkspaces)).toEqual(['ws-team']);
    expect(ids(plan.leaveWorkspaces)).toEqual(['ws-theirs']);
  });
});

describe('confirmationMatches', () => {
  it('accepts the email ignoring case and surrounding spaces', () => {
    expect(confirmationMatches('  Ada@Example.com ', 'ada@example.com')).toBe(
      true,
    );
  });

  it('refuses anything else', () => {
    expect(confirmationMatches('ada', 'ada@example.com')).toBe(false);
    expect(confirmationMatches('', 'ada@example.com')).toBe(false);
    expect(confirmationMatches('DELETE', 'ada@example.com')).toBe(false);
  });
});
