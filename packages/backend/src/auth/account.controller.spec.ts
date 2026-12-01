import { BadRequestException } from '@nestjs/common';
import type { Response } from 'express';
import type { AccountDeletionService } from '../user/account-deletion.service';
import { AccountController } from './account.controller';
import type { AuthenticatedRequest } from './auth.types';

function setup() {
  const accountDeletion = {
    preview: jest.fn().mockResolvedValue({
      deleteWorkspaces: [],
      leaveWorkspaces: [],
      blockingWorkspaces: [],
    }),
    deleteAccount: jest.fn().mockResolvedValue(undefined),
  };
  const controller = new AccountController(
    accountDeletion as unknown as AccountDeletionService,
  );
  const res = { clearCookie: jest.fn<void, [string, unknown]>() };
  const req = { user: { id: 7 } } as unknown as AuthenticatedRequest;
  return { accountDeletion, controller, res, req };
}

describe('AccountController', () => {
  it('previews the deletion for the signed-in user', async () => {
    const { accountDeletion, controller, req } = setup();
    await controller.deletionPreview(req);
    expect(accountDeletion.preview).toHaveBeenCalledWith(7);
  });

  it('deletes the signed-in account and expires the session cookies', async () => {
    const { accountDeletion, controller, res, req } = setup();

    await controller.deleteMe(
      req,
      { confirmation: 'ada@example.com' },
      res as unknown as Response,
    );

    expect(accountDeletion.deleteAccount).toHaveBeenCalledWith(
      7,
      'ada@example.com',
    );
    const cleared = res.clearCookie.mock.calls.map(([name]) => name);
    expect(cleared).toEqual(
      expect.arrayContaining(['wafflebase_session', 'wafflebase_refresh']),
    );
  });

  it('keeps the session when the deletion is refused', async () => {
    const { accountDeletion, controller, res, req } = setup();
    accountDeletion.deleteAccount.mockRejectedValue(
      new BadRequestException('wrong confirmation'),
    );

    await expect(
      controller.deleteMe(
        req,
        { confirmation: 'nope' },
        res as unknown as Response,
      ),
    ).rejects.toThrow(BadRequestException);
    expect(res.clearCookie).not.toHaveBeenCalled();
  });
});
