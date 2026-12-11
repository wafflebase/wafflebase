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
  emojiDimensions,
  MAX_EMOJI_BYTES,
  MAX_EMOJI_DIMENSION,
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

/** A PNG header: signature, then IHDR declaring `w`×`h`. */
function png(w: number, h: number): Buffer {
  const ihdr = Buffer.alloc(25);
  ihdr.writeUInt32BE(13, 0);
  ihdr.write('IHDR', 4, 'latin1');
  ihdr.writeUInt32BE(w, 8);
  ihdr.writeUInt32BE(h, 12);
  ihdr[16] = 8; // bit depth
  ihdr[17] = 6; // RGBA
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    ihdr,
  ]);
}

/** A GIF89a header with a `w`×`h` logical screen. */
function gif(w: number, h: number, version = '89a'): Buffer {
  const b = Buffer.alloc(13);
  b.write(`GIF${version}`, 0, 'latin1');
  b.writeUInt16LE(w, 6);
  b.writeUInt16LE(h, 8);
  return b;
}

/** A RIFF/WEBP container holding one `chunk` whose payload is `data`. */
function webp(chunk: string, data: Buffer): Buffer {
  const head = Buffer.alloc(20);
  head.write('RIFF', 0, 'latin1');
  head.writeUInt32LE(12 + data.length, 4);
  head.write('WEBP', 8, 'latin1');
  head.write(chunk, 12, 'latin1');
  head.writeUInt32LE(data.length, 16);
  return Buffer.concat([head, data]);
}

/** Lossy WebP: a key-frame tag, start code, then 14-bit width and height. */
function webpVp8(w: number, h: number): Buffer {
  const d = Buffer.alloc(10);
  d.set([0x9d, 0x01, 0x2a], 3);
  d.writeUInt16LE(w, 6);
  d.writeUInt16LE(h, 8);
  return webp('VP8 ', d);
}

/** Lossless WebP: 0x2f, then width-1 and height-1 packed in 14 bits each. */
function webpVp8l(w: number, h: number): Buffer {
  const bits = (w - 1) | ((h - 1) << 14);
  const d = Buffer.alloc(5);
  d[0] = 0x2f;
  d.writeUInt32LE(bits >>> 0, 1);
  return webp('VP8L', d);
}

/** Extended WebP: flags, then 24-bit width-1 and height-1. */
function webpVp8x(w: number, h: number): Buffer {
  const d = Buffer.alloc(10);
  d.writeUIntLE(w - 1, 4, 3);
  d.writeUIntLE(h - 1, 7, 3);
  return webp('VP8X', d);
}

const PNG = png(64, 64);
const GIF87 = gif(1, 1, '87a');
const GIF89 = gif(1, 1);
const WEBP = webpVp8(32, 32);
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
    getObject: jest
      .fn()
      .mockResolvedValue({ body: PNG, contentType: 'image/png' }),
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

describe('emojiDimensions', () => {
  it.each([
    ['PNG', png(300, 20), 'image/png'],
    ['GIF', gif(300, 20), 'image/gif'],
    ['lossy WebP', webpVp8(300, 20), 'image/webp'],
    ['lossless WebP', webpVp8l(300, 20), 'image/webp'],
    ['extended WebP', webpVp8x(300, 20), 'image/webp'],
  ] as const)('reads the canvas size of a %s', (_l, bytes, type) => {
    expect(emojiDimensions(bytes, type)).toEqual({ width: 300, height: 20 });
  });

  it('reads the extremes each WebP form can declare', () => {
    // VP8L packs 14 bits of size-1, so its range is 1..16384.
    expect(emojiDimensions(webpVp8l(1, 16384), 'image/webp')).toEqual({
      width: 1,
      height: 16384,
    });
    expect(emojiDimensions(webpVp8l(16384, 1), 'image/webp')).toEqual({
      width: 16384,
      height: 1,
    });
    // VP8 keeps the top two bits of each field for the scale.
    const scaled = webpVp8(100, 50);
    scaled.writeUInt16LE(0xc000 | 100, 26);
    expect(emojiDimensions(scaled, 'image/webp')).toEqual({
      width: 100,
      height: 50,
    });
    expect(emojiDimensions(webpVp8x(1 << 24, 1), 'image/webp')).toEqual({
      width: 1 << 24,
      height: 1,
    });
  });

  it.each([
    ['PNG', png(1, 1).subarray(0, 23), 'image/png'],
    ['GIF', gif(1, 1).subarray(0, 9), 'image/gif'],
    ['lossy WebP', webpVp8(1, 1).subarray(0, 29), 'image/webp'],
    ['lossless WebP', webpVp8l(1, 1).subarray(0, 24), 'image/webp'],
    ['extended WebP', webpVp8x(1, 1).subarray(0, 29), 'image/webp'],
  ] as const)('is null for a truncated %s header', (_l, bytes, type) => {
    expect(emojiDimensions(bytes, type)).toBeNull();
  });

  it('is null for a PNG whose first chunk is not IHDR', () => {
    const bytes = png(1, 1);
    bytes.write('IDAT', 12, 'latin1');
    expect(emojiDimensions(bytes, 'image/png')).toBeNull();
  });

  it('is null for a WebP of an unknown chunk', () => {
    expect(
      emojiDimensions(webp('ALPH', Buffer.alloc(16)), 'image/webp'),
    ).toBeNull();
  });

  it.each([
    ['lossy WebP', webpVp8(300, 20), 25],
    ['lossless WebP', webpVp8l(300, 20), 20],
  ] as const)(
    'is null for a %s whose payload signature is wrong',
    (_l, bytes, at) => {
      const corrupt = Buffer.from(bytes);
      corrupt[at] ^= 0xff;
      expect(emojiDimensions(corrupt, 'image/webp')).toBeNull();
    },
  );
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
        url: `/workspaces/w1/chat/emoji/${EMOJI_ID}/image`,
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
  it('stores the image under the workspace emoji prefix with the sniffed type, inserts and announces', async () => {
    const h = setup();

    const dto = await h.service.create(ME, 'acme', 'shipit', PNG);

    // The workspace id resolved from the slug, not the slug.
    expect(h.images.upload).toHaveBeenCalledWith(
      PNG,
      'image/png',
      'shipit',
      'w1/emoji',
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
    expect(dto.url).toBe(`/workspaces/w1/chat/emoji/${EMOJI_ID}/image`);
  });

  it.each([
    ['1025 wide', png(MAX_EMOJI_DIMENSION + 1, 1)],
    ['1025 tall', gif(1, MAX_EMOJI_DIMENSION + 1)],
    ['0 high', png(16, 0)],
    ['0 wide', gif(0, 16)],
    ['huge, lossless', webpVp8l(4096, 4096)],
    ['huge, extended', webpVp8x(1, 100_000)],
  ])(
    'refuses an image %s with a 400 before storing anything',
    async (_l, file) => {
      const h = setup();
      await expect(h.service.create(ME, 'w1', 'shipit', file)).rejects.toThrow(
        `at most ${MAX_EMOJI_DIMENSION}×${MAX_EMOJI_DIMENSION} pixels`,
      );
      await expect(
        h.service.create(ME, 'w1', 'shipit', file),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(h.images.upload).not.toHaveBeenCalled();
    },
  );

  it.each([
    ['a PNG cut short of its IHDR', png(1, 1).subarray(0, 20)],
    ['a WebP of an unknown chunk', webp('ALPH', Buffer.alloc(16))],
  ])('refuses %s as a bad type with a 400', async (_l, file) => {
    const h = setup();
    await expect(h.service.create(ME, 'w1', 'shipit', file)).rejects.toThrow(
      'Emoji must be a PNG, GIF or WebP image',
    );
    expect(h.images.upload).not.toHaveBeenCalled();
  });

  it.each([
    ['PNG', png(MAX_EMOJI_DIMENSION, MAX_EMOJI_DIMENSION)],
    ['GIF', gif(MAX_EMOJI_DIMENSION, MAX_EMOJI_DIMENSION)],
    ['lossy WebP', webpVp8(MAX_EMOJI_DIMENSION, MAX_EMOJI_DIMENSION)],
    ['lossless WebP', webpVp8l(MAX_EMOJI_DIMENSION, MAX_EMOJI_DIMENSION)],
    ['extended WebP', webpVp8x(MAX_EMOJI_DIMENSION, MAX_EMOJI_DIMENSION)],
  ])('takes a %s of exactly the dimension cap', async (_l, file) => {
    const h = setup();
    await expect(
      h.service.create(ME, 'w1', 'shipit', file),
    ).resolves.toBeDefined();
    expect(h.images.upload).toHaveBeenCalled();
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

    expect(h.images.delete).toHaveBeenCalledWith(`w1/emoji/${IMAGE_ID}`);
    expect(h.bus.notifyEmoji).not.toHaveBeenCalled();
  });

  it('deletes the stored image on any other insert failure and rethrows it', async () => {
    const boom = new Error('db down');
    const h = setup({ createError: boom });
    await expect(h.service.create(ME, 'w1', 'shipit', PNG)).rejects.toBe(boom);
    expect(h.images.delete).toHaveBeenCalledWith(`w1/emoji/${IMAGE_ID}`);
  });

  it('is 404 for a non-member', async () => {
    const h = setup({ nonMember: true });
    await expect(h.service.create(ME, 'w1', 'shipit', PNG)).rejects.toThrow(
      NotFoundException,
    );
  });
});

describe('ChatEmojiService.image', () => {
  it("returns the emoji's object from the workspace emoji prefix", async () => {
    const h = setup();

    const got = await h.service.image(ME, 'acme', EMOJI_ID);

    expect(h.channels.assertWorkspaceMember).toHaveBeenCalledWith(ME, 'acme');
    // Scoped to the resolved workspace, so another workspace's id misses.
    expect(h.prisma.workspaceEmoji.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: EMOJI_ID, workspaceId: 'w1' } }),
    );
    expect(h.images.getObject).toHaveBeenCalledWith(`w1/emoji/${IMAGE_ID}`);
    expect(got).toEqual({ body: PNG, contentType: 'image/png' });
  });

  it('is 404 for an unknown id or one of another workspace', async () => {
    const h = setup({ existing: null });
    await expect(h.service.image(ME, 'w1', EMOJI_ID)).rejects.toThrow(
      NotFoundException,
    );
    expect(h.images.getObject).not.toHaveBeenCalled();
  });

  it('is 404 when the stored image is gone', async () => {
    const h = setup();
    h.images.getObject.mockRejectedValue(new Error('NoSuchKey'));
    await expect(h.service.image(ME, 'w1', EMOJI_ID)).rejects.toThrow(
      NotFoundException,
    );
  });

  it('is 404 for a non-member, before any lookup', async () => {
    const h = setup({ nonMember: true });
    await expect(h.service.image(ME, 'w1', EMOJI_ID)).rejects.toThrow(
      NotFoundException,
    );
    expect(h.prisma.workspaceEmoji.findFirst).not.toHaveBeenCalled();
    expect(h.images.getObject).not.toHaveBeenCalled();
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
    expect(h.images.delete).toHaveBeenCalledWith(`w1/emoji/${IMAGE_ID}`);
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
    image: jest.fn(),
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
    service.image
      .mockReset()
      .mockResolvedValue({ body: PNG, contentType: 'image/png' });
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

  it('GET :id/image serves the bytes privately, immutably and unsniffed', async () => {
    const res = await request(server())
      .get(`/workspaces/w1/chat/emoji/${EMOJI_ID}/image`)
      .buffer(true)
      .parse((r, cb) => {
        const chunks: Buffer[] = [];
        r.on('data', (c: Buffer) => chunks.push(c));
        r.on('end', () => cb(null, Buffer.concat(chunks)));
      });
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toBe('image/png');
    expect(res.headers['cache-control']).toBe(
      'private, max-age=31536000, immutable',
    );
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect((res.body as Buffer).equals(PNG)).toBe(true);
    expect(service.image).toHaveBeenCalledWith(ME, 'w1', EMOJI_ID);
  });

  it('GET :id/image passes a 404 through', async () => {
    service.image.mockRejectedValue(new NotFoundException('Emoji not found'));
    const res = await request(server()).get(
      `/workspaces/w1/chat/emoji/${EMOJI_ID}/image`,
    );
    expect(res.status).toBe(404);
  });
});
