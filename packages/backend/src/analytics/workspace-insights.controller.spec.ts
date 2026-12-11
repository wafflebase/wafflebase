import { NotFoundException } from '@nestjs/common';
import { PrismaService } from '../database/prisma.service';
import { WorkspaceService } from '../workspace/workspace.service';
import { AnalyticsWarehouseService } from './analytics-warehouse.service';
import { WorkspaceInsightsController } from './workspace-insights.controller';
import { WorkspaceInsightsService } from './workspace-insights.service';

describe('WorkspaceInsightsController', () => {
  const WS = '11111111-1111-1111-1111-111111111111';

  function setup(member: { role: string } | null, warehouseOn = false) {
    const insights = {
      realtime: jest.fn().mockResolvedValue({ kind: 'realtime' }),
      content: jest.fn().mockResolvedValue({ kind: 'content' }),
      sharing: jest.fn().mockResolvedValue({ kind: 'sharing' }),
    };
    const workspace = {
      resolveId: jest.fn().mockResolvedValue(WS),
    };
    const findUnique = jest.fn().mockResolvedValue(member);
    const prisma = {
      workspaceMember: { findUnique },
      document: {
        findMany: jest.fn().mockResolvedValue([{ id: 'd1' }, { id: 'd2' }]),
      },
    };
    const warehouse = {
      isEnabled: jest.fn().mockReturnValue(warehouseOn),
      getLiveShareViewers: jest.fn().mockResolvedValue(3),
    };
    const controller = new WorkspaceInsightsController(
      insights as unknown as WorkspaceInsightsService,
      workspace as unknown as WorkspaceService,
      prisma as unknown as PrismaService,
      warehouse as unknown as AnalyticsWarehouseService,
    );
    const req = { user: { id: 7 } } as never;
    return { controller, insights, workspace, findUnique, warehouse, req };
  }

  it('resolves a slug and serves realtime to a member', async () => {
    const { controller, insights, workspace, findUnique, req } = setup({
      role: 'member',
    });
    await expect(controller.realtime('my-ws', req)).resolves.toEqual({
      kind: 'realtime',
    });
    expect(workspace.resolveId).toHaveBeenCalledWith('my-ws');
    expect(findUnique).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { workspaceId_userId: { workspaceId: WS, userId: 7 } },
      }),
    );
    expect(insights.realtime).toHaveBeenCalledWith(WS, 7, expect.any(Function));
  });

  it('reads live share viewers over the workspace documents', async () => {
    const { controller, insights, warehouse, req } = setup(
      { role: 'member' },
      true,
    );
    await controller.realtime('my-ws', req);
    const [[, , provider]] = insights.realtime.mock.calls as unknown as [
      string,
      number,
      (id: string) => Promise<number | null>,
    ][];
    await expect(provider(WS)).resolves.toBe(3);
    expect(warehouse.getLiveShareViewers).toHaveBeenCalledWith(['d1', 'd2']);
  });

  it('answers null share viewers without a warehouse', async () => {
    const { controller, insights, warehouse, req } = setup({ role: 'member' });
    await controller.realtime('my-ws', req);
    const [[, , provider]] = insights.realtime.mock.calls as unknown as [
      string,
      number,
      (id: string) => Promise<number | null>,
    ][];
    await expect(provider(WS)).resolves.toBeNull();
    expect(warehouse.getLiveShareViewers).not.toHaveBeenCalled();
  });

  it.each(['realtime', 'content', 'sharing'] as const)(
    'answers 404 to a non-member on %s',
    async (route) => {
      const { controller, insights, req } = setup(null);
      const call =
        route === 'content'
          ? controller.content(WS, req, undefined, undefined)
          : controller[route](WS, req);
      await expect(call).rejects.toBeInstanceOf(NotFoundException);
      expect(insights[route]).not.toHaveBeenCalled();
    },
  );

  it('propagates a 404 for an unknown slug', async () => {
    const { controller, workspace, req } = setup({ role: 'owner' });
    workspace.resolveId.mockRejectedValue(new NotFoundException());
    await expect(
      controller.content('nope', req, undefined, undefined),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('passes the resolved window to content', async () => {
    const { controller, insights, req } = setup({ role: 'member' });
    await controller.content(
      WS,
      req,
      '2026-12-01T00:00:00.000Z',
      '2026-11-01T00:00:00.000Z',
    );
    const [, lo, hi] = insights.content.mock.calls[0] as [string, Date, Date];
    // A reversed range is swapped, as on the Overview tab.
    expect(lo.toISOString()).toBe('2026-11-01T00:00:00.000Z');
    expect(hi.toISOString()).toBe('2026-12-01T00:00:00.000Z');
  });

  it('answers 404 to a non-owner member on sharing', async () => {
    const { controller, insights, req } = setup({ role: 'member' });
    await expect(controller.sharing(WS, req)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(insights.sharing).not.toHaveBeenCalled();
  });

  it('serves sharing to an owner', async () => {
    const { controller, insights, req } = setup({ role: 'owner' });
    await expect(controller.sharing(WS, req)).resolves.toEqual({
      kind: 'sharing',
    });
    expect(insights.sharing).toHaveBeenCalledWith(WS);
  });
});
