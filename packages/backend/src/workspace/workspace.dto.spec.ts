import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import {
  CreateInviteDto,
  CreateWorkspaceDto,
  ReorderWorkspacesDto,
  UpdateWorkspaceDto,
} from './workspace.dto';

async function errorsFor<T extends object>(
  cls: new () => T,
  payload: Record<string, unknown>,
) {
  const instance = plainToInstance(cls, payload);
  return validate(instance, {
    whitelist: true,
    forbidNonWhitelisted: true,
  });
}

describe('CreateWorkspaceDto', () => {
  it('accepts a valid name', async () => {
    expect(
      await errorsFor(CreateWorkspaceDto, { name: 'Marketing' }),
    ).toHaveLength(0);
  });

  it('rejects an empty name', async () => {
    const errs = await errorsFor(CreateWorkspaceDto, { name: '' });
    expect(errs).not.toHaveLength(0);
  });

  it('rejects unknown properties', async () => {
    const errs = await errorsFor(CreateWorkspaceDto, {
      name: 'ok',
      role: 'owner',
    });
    expect(errs).not.toHaveLength(0);
  });
});

describe('UpdateWorkspaceDto', () => {
  it('accepts a valid slug', async () => {
    expect(
      await errorsFor(UpdateWorkspaceDto, { slug: 'acme-team' }),
    ).toHaveLength(0);
  });

  it('rejects a slug starting with a hyphen', async () => {
    const errs = await errorsFor(UpdateWorkspaceDto, { slug: '-acme' });
    expect(errs).not.toHaveLength(0);
  });

  it('rejects a slug with uppercase characters', async () => {
    const errs = await errorsFor(UpdateWorkspaceDto, { slug: 'Acme' });
    expect(errs).not.toHaveLength(0);
  });
});

describe('ReorderWorkspacesDto', () => {
  // Real v4 ids, the shape Prisma's `uuid()` gives every workspace.
  const A = '3f2b8c1e-9d4a-4e6b-8a1c-2d5e7f9b0c13';
  const B = 'a7c4e2d0-1b3f-4c5a-9e8d-6f0a2b4c6d81';

  it('accepts a list of distinct UUIDs', async () => {
    expect(
      await errorsFor(ReorderWorkspacesDto, { workspaceIds: [B, A] }),
    ).toHaveLength(0);
  });

  // Duplicates pass here and are refused by `WorkspaceService.reorder`.
  it('leaves duplicates to the service', async () => {
    expect(
      await errorsFor(ReorderWorkspacesDto, { workspaceIds: [A, B, A] }),
    ).toHaveLength(0);
  });

  it.each([
    ['missing', {}],
    ['not an array', { workspaceIds: A }],
    ['empty', { workspaceIds: [] }],
    ['a non-UUID entry', { workspaceIds: [A, 'my-workspace'] }],
    ['a non-string entry', { workspaceIds: [A, 7] }],
    [
      'over 1000 entries',
      {
        workspaceIds: Array.from(
          { length: 1001 },
          (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`,
        ),
      },
    ],
    ['an unknown property', { workspaceIds: [A], userId: 1 }],
  ])('rejects workspaceIds that are %s', async (_label, payload) => {
    expect(await errorsFor(ReorderWorkspacesDto, payload)).not.toHaveLength(0);
  });
});

describe('CreateInviteDto', () => {
  it('accepts role=member', async () => {
    expect(
      await errorsFor(CreateInviteDto, { role: 'member' }),
    ).toHaveLength(0);
  });

  it('accepts role=owner', async () => {
    expect(
      await errorsFor(CreateInviteDto, { role: 'owner' }),
    ).toHaveLength(0);
  });

  it('rejects an arbitrary role string (no privilege smuggling)', async () => {
    const errs = await errorsFor(CreateInviteDto, { role: 'superadmin' });
    expect(errs).not.toHaveLength(0);
  });

  it('rejects expiration formats the service cannot parse', async () => {
    expect(
      await errorsFor(CreateInviteDto, { expiration: '7days' }),
    ).not.toHaveLength(0);
    expect(
      await errorsFor(CreateInviteDto, { expiration: 'forever' }),
    ).not.toHaveLength(0);
  });

  it('accepts expiration like 7d / 12h', async () => {
    expect(
      await errorsFor(CreateInviteDto, { expiration: '7d' }),
    ).toHaveLength(0);
    expect(
      await errorsFor(CreateInviteDto, { expiration: '12h' }),
    ).toHaveLength(0);
  });
});

describe('UpdateWorkspaceDto chatEnabled', () => {
  it('accepts a boolean', async () => {
    expect(
      await errorsFor(UpdateWorkspaceDto, { chatEnabled: true }),
    ).toHaveLength(0);
    expect(
      await errorsFor(UpdateWorkspaceDto, { chatEnabled: false }),
    ).toHaveLength(0);
  });

  it('rejects a non-boolean', async () => {
    const errs = await errorsFor(UpdateWorkspaceDto, { chatEnabled: 'yes' });
    expect(errs).not.toHaveLength(0);
  });
});
