import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
  PayloadTooLargeException,
} from '@nestjs/common';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { ThrottlerModule } from '@nestjs/throttler';
import { Prisma } from '@prisma/client';
import * as request from 'supertest';
import type { App } from 'supertest/types';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { PrismaService } from '../database/prisma.service';
import { ImageService } from '../image/image.service';
import { ChatBus } from './chat-bus';
import { ChatChannelService } from './chat-channel.service';
import {
  ChatEmojiService,
  MAX_EMOJI_BYTES,
  MAX_WORKSPACE_EMOJI,
  sniffEmojiType,
  standardShortcodes,
  validateEmojiName,
} from './chat-emoji';
import { ChatCustomEmojiController } from './chat-emoji.controller';

const ME = 1;
const OTHER = 2;
const EMOJI_ID = '0f8b2c1e-4a5d-4e6f-9a0b-1c2d3e4f5a6b';
const IMAGE_ID = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa.png';

const PNG = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d,
]);
const GIF87 = Buffer.from('GIF87a\x01\x00\x01\x00', 'latin1');
const GIF89 = Buffer.from('GIF89a\x01\x00\x01\x00', 'latin1');
const WEBP = Buffer.concat([
  Buffer.from('RIFF', 'latin1'),
  Buffer.from([0x1a, 0, 0, 0]),
  Buffer.from('WEBPVP8 ', 'latin1'),
]);
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46]);

function uniqueViolation() {
  return new Prisma.PrismaClientKnownRequestError('Unique constraint', {
    code: 'P2002',
    clientVersion: 'test',
  });
}

/**
 * `ChatEmojiService` against a hand-rolled Prisma, with membership and the
 * image store stubbed.
 */
function setup(
  opts: {
    role?: string;
    nonMember?: boolean;
    count?: number;
    taken?: boolean;
    createError?: Error;
    /** The row `remove` finds. */
    existing?: { createdById: number | null } | null;
  } = {},
) {
  const {
    role = 'member',
    nonMember = false,
    count = 0,
    taken = false,
    createError,
    existing = { createdById: ME },
  } = opts;
  const row = {
    id: EMOJI_ID,
    name: 'shipit',
    imageId: IMAGE_ID,
    createdAt: new Date('2026-12-12T00:00:00.000Z'),
    createdBy: { id: ME, username: 'me' },
  };
  const tx = {
    workspaceEmoji: { deleteMany: jest.fn().mockResolvedValue({ count: 1 }) },
    chatMessageReaction: {
      deleteMany: jest.fn().mockResolvedValue({ count: 3 }),
    },
    chatEmojiRecent: { deleteMany: jest.fn().mockResolvedValue({ count: 2 }) },
  };
  const order: string[] = [];
  tx.workspaceEmoji.deleteMany.mockImplementation(() => {
    order.push('emoji');
    return Promise.resolve({ count: 1 });
  });
  tx.chatMessageReaction.deleteMany.mockImplementation(() => {
    order.push('reactions');
    return Promise.resolve({ count: 3 });
  });
  tx.chatEmojiRecent.deleteMany.mockImplementation(() => {
    order.push('recents');
    return Promise.resolve({ count: 2 });
  });
  const prisma = {
    workspaceEmoji: {
      findMany: jest.fn().mockResolvedValue([row]),
      count: jest.fn().mockResolvedValue(count),
      findUnique: jest.fn().mockResolvedValue(taken ? { id: 'x' } : null),
      findFirst: jest
        .fn()
        .mockResolvedValue(
          existing ? { id: EMOJI_ID, imageId: IMAGE_ID, ...existing } : null,
        ),
      create: jest.fn(() =>
        createError ? Promise.reject(createError) : Promise.resolve(row),
      ),
    },
    $transaction: jest.fn((cb: (t: typeof tx) => unknown) => {
      order.push('begin');
      return Promise.resolve(cb(tx)).then((v) => {
        order.push('commit');
        return v;
      });
    }),
  };
  const channels = {
    assertWorkspaceMember: jest.fn(() =>
      nonMember
        ? Promise.reject(new NotFoundException('Workspace not found'))
        : Promise.resolve({ workspaceId: 'w1', role }),
    ),
  };
  const images = {
    upload: jest.fn().mockResolvedValue({ id: IMAGE_ID, url: 'unused' }),
    delete: jest.fn(() => {
      order.push('image');
      return Promise.resolve();
    }),
  };
  const bus = {
    notifyEmoji: jest.fn(() => {
      order.push('announce');
      return Promise.resolve();
    }),
  };
  const service = new ChatEmojiService(
    prisma as unknown as PrismaService,
    channels as unknown as ChatChannelService,
    images as unknown as ImageService,
    bus as unknown as ChatBus,
  );
  return { service, prisma, tx, channels, images, bus, order };
}

describe('validateEmojiName', () => {
  it.each(['shipit', 'party-parrot', 'a1', 'x_y', 'a'.repeat(32)])(
    'accepts %s',
    (name) => {
      expect(validateEmojiName(name)).toBe(name);
    },
  );

  it.each([
    ['one character', 'a'],
    ['33 characters', 'a'.repeat(33)],
    ['uppercase', 'ShipIt'],
    ['colons', ':shipit:'],
    ['a space', 'ship it'],
    ['non-ASCII', 'café'],
    ['empty', ''],
    ['not a string', 42],
    ['missing', undefined],
  ])('refuses %s with a 400', (_label, name) => {
    expect(() => validateEmojiName(name)).toThrow(BadRequestException);
  });

  it.each(['smile', 'thumbsup', 'heart', 'tada', 'flag-us'])(
    'refuses the standard shortcode %s with a 400',
    (name) => {
      expect(() => validateEmojiName(name)).toThrow(BadRequestException);
      expect(() => validateEmojiName(name)).toThrow(/standard emoji/);
    },
  );

  it('loads the iamcal set, arrays of names included', () => {
    const codes = standardShortcodes();
    expect(codes.size).toBeGreaterThan(1500);
    // `thumbsup` and `+1` share one entry.
    expect(codes.has('thumbsup')).toBe(true);
    expect(codes.has('+1')).toBe(true);
  });
});

describe('sniffEmojiType', () => {
  it('reads the type from the magic bytes', () => {
    expect(sniffEmojiType(PNG)).toBe('image/png');
    expect(sniffEmojiType(GIF87)).toBe('image/gif');
    expect(sniffEmojiType(GIF89)).toBe('image/gif');
    expect(sniffEmojiType(WEBP)).toBe('image/webp');
  });

  it.each([
    ['JPEG', JPEG],
    ['SVG', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>')],
    ['a truncated PNG', PNG.subarray(0, 7)],
    [
      'RIFF that is not WebP',
      Buffer.from('RIFF\x00\x00\x00\x00WAVE', 'latin1'),
    ],
    ['GIF of an unknown version', Buffer.from('GIF90a', 'latin1')],
    ['nothing', Buffer.alloc(0)],
  ])('refuses %s', (_label, bytes) => {
    expect(sniffEmojiType(bytes)).toBeNull();
  });
});

describe('ChatEmojiService.list', () => {
  it('lists the workspace emoji by name as DTOs', async () => {
    const h = setup();

    const list = await h.service.list(ME, 'acme');

    expect(h.channels.assertWorkspaceMember).toHaveBeenCalledWith(ME, 'acme');
    expect(h.prisma.workspaceEmoji.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { workspaceId: 'w1' },
        orderBy: { name: 'asc' },
      }),
    );
    expect(list).toEqual([
      {
        id: EMOJI_ID,
        name: 'shipit',
        url: `/api/v1/workspaces/w1/images/${IMAGE_ID}`,
        createdBy: { id: ME, username: 'me' },
        createdAt: '2026-12-12T00:00:00.000Z',
      },
    ]);
  });

  it('is 404 for a non-member', async () => {
    const h = setup({ nonMember: true });
    await expect(h.service.list(ME, 'w1')).rejects.toThrow(NotFoundException);
  });
});

describe('ChatEmojiService.create', () => {
  it('stores the image under the workspace with the sniffed type, inserts and announces', async () => {
    const h = setup();

    const dto = await h.service.create(ME, 'acme', 'shipit', PNG);

    // The workspace id resolved from the slug, not the slug.
    expect(h.images.upload).toHaveBeenCalledWith(
      PNG,
      'image/png',
      'shipit',
      'w1',
    );
    expect(h.prisma.workspaceEmoji.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: {
          workspaceId: 'w1',
          name: 'shipit',
          imageId: IMAGE_ID,
          createdById: ME,
        },
      }),
    );
    expect(h.bus.notifyEmoji).toHaveBeenCalledWith('w1');
    expect(dto.url).toBe(`/api/v1/workspaces/w1/images/${IMAGE_ID}`);
  });

  it('uses the sniffed type for GIF and WebP', async () => {
    const h = setup();
    await h.service.create(ME, 'w1', 'party', GIF89);
    await h.service.create(ME, 'w1', 'party2', WEBP);
    const types = (h.images.upload.mock.calls as unknown[][]).map((c) => c[1]);
    expect(types).toEqual(['image/gif', 'image/webp']);
  });

  it.each([
    ['a bad name', 'Ship It', PNG],
    ['a standard shortcode', 'smile', PNG],
    ['a JPEG', 'shipit', JPEG],
    ['no file', 'shipit', undefined],
  ])(
    'refuses %s with a 400 before storing anything',
    async (_l, name, file) => {
      const h = setup();
      await expect(h.service.create(ME, 'w1', name, file)).rejects.toThrow(
        BadRequestException,
      );
      expect(h.images.upload).not.toHaveBeenCalled();
      expect(h.bus.notifyEmoji).not.toHaveBeenCalled();
    },
  );

  it('refuses more than the byte cap with a 413, and takes exactly the cap', async () => {
    const h = setup();
    const big = Buffer.concat([PNG, Buffer.alloc(MAX_EMOJI_BYTES)]);
    await expect(h.service.create(ME, 'w1', 'shipit', big)).rejects.toThrow(
      PayloadTooLargeException,
    );
    const exact = Buffer.concat([
      PNG,
      Buffer.alloc(MAX_EMOJI_BYTES - PNG.length),
    ]);
    await expect(
      h.service.create(ME, 'w1', 'shipit', exact),
    ).resolves.toBeDefined();
  });

  it(`refuses a workspace that has ${MAX_WORKSPACE_EMOJI} already with a 409`, async () => {
    const h = setup({ count: MAX_WORKSPACE_EMOJI });
    await expect(h.service.create(ME, 'w1', 'shipit', PNG)).rejects.toThrow(
      ConflictException,
    );
    expect(h.images.upload).not.toHaveBeenCalled();
  });

  it('takes the 500th', async () => {
    const h = setup({ count: MAX_WORKSPACE_EMOJI - 1 });
    await expect(
      h.service.create(ME, 'w1', 'shipit', PNG),
    ).resolves.toBeDefined();
  });

  it('refuses a taken name with a 409 before storing anything', async () => {
    const h = setup({ taken: true });
    await expect(h.service.create(ME, 'w1', 'shipit', PNG)).rejects.toThrow(
      ConflictException,
    );
    expect(h.images.upload).not.toHaveBeenCalled();
  });

  it('turns a racing duplicate into a 409 and deletes the stored image', async () => {
    const h = setup({ createError: uniqueViolation() });

    await expect(h.service.create(ME, 'w1', 'shipit', PNG)).rejects.toThrow(
      ConflictException,
    );

    expect(h.images.delete).toHaveBeenCalledWith(`w1/${IMAGE_ID}`);
    expect(h.bus.notifyEmoji).not.toHaveBeenCalled();
  });

  it('deletes the stored image on any other insert failure and rethrows it', async () => {
    const boom = new Error('db down');
    const h = setup({ createError: boom });
    await expect(h.service.create(ME, 'w1', 'shipit', PNG)).rejects.toBe(boom);
    expect(h.images.delete).toHaveBeenCalledWith(`w1/${IMAGE_ID}`);
  });

  it('is 404 for a non-member', async () => {
    const h = setup({ nonMember: true });
    await expect(h.service.create(ME, 'w1', 'shipit', PNG)).rejects.toThrow(
      NotFoundException,
    );
  });
});

describe('ChatEmojiService.remove', () => {
  it('lets the uploader delete: row, reactions and recents in one transaction, then the image, then announces', async () => {
    const h = setup({ existing: { createdById: ME } });

    await h.service.remove(ME, 'w1', EMOJI_ID);

    expect(h.order).toEqual([
      'begin',
      'emoji',
      'reactions',
      'recents',
      'commit',
      'image',
      'announce',
    ]);
    const key = `custom:${EMOJI_ID}`;
    expect(h.tx.workspaceEmoji.deleteMany).toHaveBeenCalledWith({
      where: { id: EMOJI_ID, workspaceId: 'w1' },
    });
    expect(h.tx.chatMessageReaction.deleteMany).toHaveBeenCalledWith({
      where: { emoji: key },
    });
    expect(h.tx.chatEmojiRecent.deleteMany).toHaveBeenCalledWith({
      where: { emoji: key },
    });
    expect(h.images.delete).toHaveBeenCalledWith(`w1/${IMAGE_ID}`);
    expect(h.bus.notifyEmoji).toHaveBeenCalledWith('w1');
  });

  it("lets the owner delete somebody else's emoji", async () => {
    const h = setup({ role: 'owner', existing: { createdById: OTHER } });
    await h.service.remove(ME, 'w1', EMOJI_ID);
    expect(h.tx.workspaceEmoji.deleteMany).toHaveBeenCalled();
  });

  it.each([
    ["somebody else's", { createdById: OTHER }],
    ["a deleted uploader's", { createdById: null }],
  ])('refuses a member deleting %s emoji with a 403', async (_l, existing) => {
    const h = setup({ role: 'member', existing });
    await expect(h.service.remove(ME, 'w1', EMOJI_ID)).rejects.toThrow(
      ForbiddenException,
    );
    expect(h.prisma.$transaction).not.toHaveBeenCalled();
    expect(h.bus.notifyEmoji).not.toHaveBeenCalled();
  });

  it('is 404 for an unknown id or one of another workspace', async () => {
    const h = setup({ existing: null });
    await expect(h.service.remove(ME, 'w1', EMOJI_ID)).rejects.toThrow(
      NotFoundException,
    );
    expect(h.prisma.workspaceEmoji.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: EMOJI_ID, workspaceId: 'w1' } }),
    );
  });

  it('is 404 when a racing delete removed the row first', async () => {
    const h = setup();
    h.tx.workspaceEmoji.deleteMany.mockResolvedValue({ count: 0 });
    await expect(h.service.remove(ME, 'w1', EMOJI_ID)).rejects.toThrow(
      NotFoundException,
    );
    expect(h.images.delete).not.toHaveBeenCalled();
  });

  it('still announces when the image delete fails', async () => {
    const h = setup();
    h.images.delete.mockRejectedValue(new Error('s3 down'));
    await expect(h.service.remove(ME, 'w1', EMOJI_ID)).resolves.toBeUndefined();
    expect(h.bus.notifyEmoji).toHaveBeenCalledWith('w1');
  });
});

describe('ChatCustomEmojiController (HTTP)', () => {
  const service = {
    list: jest.fn(),
    create: jest.fn(),
    remove: jest.fn(),
  };
  let app: INestApplication;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [ThrottlerModule.forRoot([{ ttl: 60_000, limit: 1000 }])],
      controllers: [ChatCustomEmojiController],
      providers: [{ provide: ChatEmojiService, useValue: service }],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({
        canActivate: (ctx: {
          switchToHttp: () => { getRequest: () => { user?: unknown } };
        }) => {
          ctx.switchToHttp().getRequest().user = { id: ME };
          return true;
        },
      })
      .compile();
    app = moduleRef.createNestApplication();
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    service.list.mockReset().mockResolvedValue([]);
    service.create.mockReset().mockResolvedValue({ id: EMOJI_ID });
    service.remove.mockReset().mockResolvedValue(undefined);
  });

  const server = () => app.getHttpServer() as App;

  it('GET wraps the list in { emoji }', async () => {
    const res = await request(server()).get('/workspaces/w1/chat/emoji');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ emoji: [] });
    expect(service.list).toHaveBeenCalledWith(ME, 'w1');
  });

  it('POST passes the name and the bytes, ignoring the declared MIME', async () => {
    const res = await request(server())
      .post('/workspaces/w1/chat/emoji')
      .field('name', 'shipit')
      .attach('file', PNG, {
        filename: 'shipit.txt',
        contentType: 'text/plain',
      });
    expect(res.status).toBe(201);
    expect(service.create).toHaveBeenCalledWith(
      ME,
      'w1',
      'shipit',
      expect.any(Buffer),
    );
    const sent = (service.create.mock.calls as unknown[][])[0][3] as Buffer;
    expect(sent.equals(PNG)).toBe(true);
  });

  it('POST stops reading past the byte cap with a 413', async () => {
    const res = await request(server())
      .post('/workspaces/w1/chat/emoji')
      .field('name', 'shipit')
      .attach('file', Buffer.alloc(MAX_EMOJI_BYTES + 1024), {
        filename: 'big.png',
        contentType: 'image/png',
      });
    expect(res.status).toBe(413);
    expect(service.create).not.toHaveBeenCalled();
  });

  it('POST admits an image of exactly the cap', async () => {
    const res = await request(server())
      .post('/workspaces/w1/chat/emoji')
      .field('name', 'shipit')
      .attach('file', Buffer.alloc(MAX_EMOJI_BYTES), {
        filename: 'exact.png',
        contentType: 'image/png',
      });
    expect(res.status).toBe(201);
  });

  it('DELETE answers 204 with no body', async () => {
    const res = await request(server()).delete(
      `/workspaces/w1/chat/emoji/${EMOJI_ID}`,
    );
    expect(res.status).toBe(204);
    expect(res.text).toBe('');
    expect(service.remove).toHaveBeenCalledWith(ME, 'w1', EMOJI_ID);
  });
});
