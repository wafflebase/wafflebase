import { Test } from '@nestjs/testing';
import { ValidationPipe, type INestApplication } from '@nestjs/common';
import * as request from 'supertest';
import type { App } from 'supertest/types';
import { WorkspaceController } from './workspace.controller';
import { WorkspaceService } from './workspace.service';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';

// The reorder contract over HTTP: the route the frontend's
// `reorderWorkspaces` calls, the body it sends, and the global pipe that
// validates it (the same options as main.ts).
describe('WorkspaceController PUT /workspaces/order', () => {
  const A = '0b6a5c4e-1f2d-4c3b-9a8e-7d6c5b4a3f21';
  const B = 'c7e1d2f3-4a5b-4c6d-8e9f-0a1b2c3d4e5f';
  const reorder = jest.fn();
  const findOne = jest.fn();
  let app: INestApplication;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [WorkspaceController],
      providers: [
        { provide: WorkspaceService, useValue: { reorder, findOne } },
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({
        canActivate: (ctx: {
          switchToHttp: () => { getRequest: () => { user?: unknown } };
        }) => {
          ctx.switchToHttp().getRequest().user = { id: '7' };
          return true;
        },
      })
      .compile();
    app = moduleRef.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    );
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  const server = () => app.getHttpServer() as App;

  beforeEach(() => {
    reorder.mockReset();
    findOne.mockReset();
  });

  it('saves the caller’s order and answers with the reordered list', async () => {
    reorder.mockResolvedValue([{ id: B }, { id: A }]);

    const res = await request(server())
      .put('/workspaces/order')
      .send({ workspaceIds: [B, A] });

    expect(res.status).toBe(200);
    expect(res.body).toEqual([{ id: B }, { id: A }]);
    expect(reorder).toHaveBeenCalledWith(7, [B, A]);
    // `order` never reached a `workspaces/:id` route as an id.
    expect(findOne).not.toHaveBeenCalled();
  });

  it.each([
    ['no body', undefined],
    ['an empty list', { workspaceIds: [] }],
    ['a non-UUID id', { workspaceIds: ['not-a-uuid'] }],
    ['a duplicate id', { workspaceIds: [A, A] }],
    ['an unknown field', { workspaceIds: [A], extra: true }],
  ])('refuses %s with 400 before the service runs', async (_label, body) => {
    const res = await request(server()).put('/workspaces/order').send(body);

    expect(res.status).toBe(400);
    expect(reorder).not.toHaveBeenCalled();
  });
});
