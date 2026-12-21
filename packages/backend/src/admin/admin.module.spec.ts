import { Logger } from '@nestjs/common';
import { AdminController } from './admin.controller';
import { AdminModule } from './admin.module';

function moduleWith(env: Record<string, string>) {
  return new AdminModule({ get: (key: string) => env[key] } as never);
}

describe('AdminModule boot check', () => {
  afterEach(() => jest.restoreAllMocks());

  it('says nothing when only the new variable is set', () => {
    const warn = jest.spyOn(Logger.prototype, 'warn');
    const error = jest.spyOn(Logger.prototype, 'error');
    moduleWith({ WAFFLEBASE_ADMIN_IDS: '7' }).onModuleInit();
    expect(warn).not.toHaveBeenCalled();
    expect(error).not.toHaveBeenCalled();
  });

  it('errors when only a retired variable is set, since nobody is admin', () => {
    const error = jest.spyOn(Logger.prototype, 'error');
    moduleWith({ WAFFLEBASE_TEMPLATE_REVIEWER_IDS: '7' }).onModuleInit();
    expect(error).toHaveBeenCalledWith(
      expect.stringContaining('set WAFFLEBASE_ADMIN_IDS'),
    );
  });

  it('warns when a retired variable sits beside the new one', () => {
    const warn = jest.spyOn(Logger.prototype, 'warn');
    moduleWith({
      WAFFLEBASE_ADMIN_IDS: '7',
      WAFFLEBASE_MODERATOR_IDS: '7',
    }).onModuleInit();
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining('WAFFLEBASE_MODERATOR_IDS'),
    );
  });
});

describe('AdminController.summary', () => {
  it('reports each queue by name', async () => {
    const controller = new AdminController(
      {
        countAwaitingAdmin: jest
          .fn()
          .mockResolvedValue({ reviews: 3, reports: 1 }),
      } as never,
      { countOpen: jest.fn().mockResolvedValue(2) } as never,
    );
    await expect(controller.summary()).resolves.toEqual({
      templateReviews: 3,
      templateReports: 1,
      contentReports: 2,
    });
  });
});
