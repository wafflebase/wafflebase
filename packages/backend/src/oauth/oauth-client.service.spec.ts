/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-return, @typescript-eslint/no-unsafe-argument -- in-memory Prisma fakes are untyped */
import type { PrismaService } from '../database/prisma.service';
import { CimdFetchError } from './cimd-fetch';
import {
  InvalidClientError,
  OAuthClientService,
  isCimdClientId,
  validateClientMetadataDocument,
} from './oauth-client.service';
import { OAuthError } from './oauth-error';
import { sha256Hex } from './oauth-crypto';

const CIMD_URL = 'https://client.example/oauth/client.json';

function makePrisma() {
  const rows = new Map<string, Record<string, unknown>>();
  const prisma = {
    oAuthClient: {
      findUnique: jest.fn(({ where }) =>
        Promise.resolve(rows.get(where.id) ?? null),
      ),
      upsert: jest.fn(({ where, create, update }) => {
        const row = rows.has(where.id)
          ? { ...rows.get(where.id), ...update }
          : { ...create, createdAt: new Date() };
        rows.set(where.id, row);
        return Promise.resolve(row);
      }),
      create: jest.fn(({ data }) => {
        const row = { ...data, createdAt: new Date() };
        rows.set(data.id, row);
        return Promise.resolve(row);
      }),
      update: jest.fn(() => Promise.resolve({})),
    },
  };
  return { rows, prisma };
}

describe('isCimdClientId', () => {
  it('accepts an https URL with a path', () => {
    expect(isCimdClientId(CIMD_URL)).toBe(true);
  });

  it.each([
    'http://client.example/client.json',
    'https://client.example',
    'https://client.example/',
    'https://client.example/a#frag',
    'https://user:pw@client.example/a',
    'https://client.example/a/../b',
    'https://client.example/./b',
  ])('refuses %s', (id) => {
    expect(isCimdClientId(id)).toBe(false);
  });
});

describe('validateClientMetadataDocument', () => {
  const valid = {
    client_id: CIMD_URL,
    client_name: 'Example Agent',
    client_uri: 'https://client.example',
    logo_uri: 'https://client.example/logo.png',
    redirect_uris: ['https://client.example/cb', 'http://127.0.0.1/cb'],
    token_endpoint_auth_method: 'none',
  };

  it('returns the display fields', () => {
    expect(validateClientMetadataDocument(CIMD_URL, valid)).toEqual({
      name: 'Example Agent',
      uri: 'https://client.example',
      logoUri: 'https://client.example/logo.png',
      redirectUris: valid.redirect_uris,
    });
  });

  it('requires client_id to equal the document URL exactly', () => {
    for (const client_id of [
      `${CIMD_URL}/`,
      'https://CLIENT.example/oauth/client.json',
      undefined,
    ]) {
      expect(() =>
        validateClientMetadataDocument(CIMD_URL, { ...valid, client_id }),
      ).toThrow(InvalidClientError);
    }
  });

  it('accepts a document whose supported methods include none', () => {
    // ChatGPT's CIMD (SEP-3149): the plural field lists what the client can
    // use, the singular one is only a legacy preference.
    const doc = {
      ...valid,
      token_endpoint_auth_method: 'private_key_jwt',
      token_endpoint_auth_methods_supported: ['none', 'private_key_jwt'],
    };
    expect(validateClientMetadataDocument(CIMD_URL, doc).redirectUris).toEqual(
      valid.redirect_uris,
    );
  });

  it('refuses confidential documents and bad redirect URIs', () => {
    const bad = [
      { ...valid, token_endpoint_auth_method: 'private_key_jwt' },
      {
        ...valid,
        token_endpoint_auth_method: 'none',
        token_endpoint_auth_methods_supported: ['private_key_jwt'],
      },
      { ...valid, token_endpoint_auth_methods_supported: 'none' },
      { ...valid, client_secret: 'x' },
      { ...valid, redirect_uris: [] },
      { ...valid, redirect_uris: ['http://client.example/cb'] },
      { ...valid, redirect_uris: 'https://client.example/cb' },
      [],
      null,
    ];
    for (const doc of bad) {
      expect(() => validateClientMetadataDocument(CIMD_URL, doc)).toThrow(
        InvalidClientError,
      );
    }
  });

  it('falls back to the host for a missing name and drops non-https links', () => {
    const meta = validateClientMetadataDocument(CIMD_URL, {
      client_id: CIMD_URL,
      redirect_uris: ['https://client.example/cb'],
      logo_uri: 'javascript:alert(1)',
    });
    expect(meta.name).toBe('client.example');
    expect(meta.logoUri).toBeNull();
  });
});

describe('OAuthClientService', () => {
  let service: OAuthClientService;
  let db: ReturnType<typeof makePrisma>;
  let fetcher: jest.Mock;

  beforeEach(() => {
    db = makePrisma();
    service = new OAuthClientService(db.prisma as unknown as PrismaService);
    fetcher = jest.fn().mockResolvedValue({
      client_id: CIMD_URL,
      client_name: 'Example Agent',
      redirect_uris: ['https://client.example/cb'],
    });
    service.fetcher = fetcher;
  });

  describe('resolveForAuthorization', () => {
    it('fetches a CIMD client, stores it, and caches it for an hour', async () => {
      const client = await service.resolveForAuthorization(CIMD_URL);
      expect(client).toMatchObject({ id: CIMD_URL, kind: 'cimd' });
      expect(db.rows.has(CIMD_URL)).toBe(true);
      await service.resolveForAuthorization(CIMD_URL);
      expect(fetcher).toHaveBeenCalledTimes(1);
    });

    it('refetches after the cache expires', async () => {
      const now = jest.spyOn(Date, 'now');
      now.mockReturnValue(1_000_000);
      await service.resolveForAuthorization(CIMD_URL);
      now.mockReturnValue(1_000_000 + 60 * 60 * 1000 + 1);
      await service.resolveForAuthorization(CIMD_URL);
      expect(fetcher).toHaveBeenCalledTimes(2);
      now.mockRestore();
    });

    it('turns fetch failures into a generic InvalidClientError (no oracle)', async () => {
      fetcher.mockRejectedValue(
        new CimdFetchError('metadata document answered HTTP 403'),
      );
      const err = await service
        .resolveForAuthorization(CIMD_URL)
        .catch((e: unknown) => e);
      expect(err).toBeInstanceOf(InvalidClientError);
      expect((err as Error).message).toBe(
        'client metadata document could not be fetched',
      );
      expect((err as Error).message).not.toMatch(/403|private/);
    });

    it('does not refetch a failing document within a minute', async () => {
      fetcher.mockRejectedValue(new CimdFetchError('timed out'));
      await expect(
        service.resolveForAuthorization(CIMD_URL),
      ).rejects.toBeInstanceOf(InvalidClientError);
      await expect(
        service.resolveForAuthorization(CIMD_URL),
      ).rejects.toBeInstanceOf(InvalidClientError);
      expect(fetcher).toHaveBeenCalledTimes(1);
    });

    it('refuses a document whose client_id differs', async () => {
      fetcher.mockResolvedValue({
        client_id: 'https://other.example/client.json',
        redirect_uris: ['https://client.example/cb'],
      });
      await expect(
        service.resolveForAuthorization(CIMD_URL),
      ).rejects.toBeInstanceOf(InvalidClientError);
    });

    it('never fetches an http client id', async () => {
      await expect(
        service.resolveForAuthorization('http://client.example/c.json'),
      ).rejects.toBeInstanceOf(InvalidClientError);
      expect(fetcher).not.toHaveBeenCalled();
    });

    it('reads registered clients and refuses unknown ids', async () => {
      db.rows.set('dcr-1', { id: 'dcr-1', kind: 'dcr' });
      await expect(service.resolveForAuthorization('dcr-1')).resolves.toEqual({
        id: 'dcr-1',
        kind: 'dcr',
      });
      await expect(
        service.resolveForAuthorization('nope'),
      ).rejects.toBeInstanceOf(InvalidClientError);
      await expect(
        service.resolveForAuthorization(undefined),
      ).rejects.toBeInstanceOf(InvalidClientError);
    });
  });

  describe('register', () => {
    it('registers a public client', async () => {
      const res = await service.register({
        client_name: 'Agent',
        redirect_uris: ['https://agent.example/cb'],
      });
      expect(res).toMatchObject({
        client_name: 'Agent',
        redirect_uris: ['https://agent.example/cb'],
        token_endpoint_auth_method: 'none',
        grant_types: ['authorization_code', 'refresh_token'],
        response_types: ['code'],
      });
      expect(db.rows.get(res.client_id)).toMatchObject({ kind: 'dcr' });
    });

    it.each([
      [{ redirect_uris: [] }, 'invalid_redirect_uri'],
      [{ redirect_uris: ['http://agent.example/cb'] }, 'invalid_redirect_uri'],
      [{ redirect_uris: ['https://a.example/cb#x'] }, 'invalid_redirect_uri'],
      [
        {
          redirect_uris: ['https://a.example/cb'],
          token_endpoint_auth_method: 'client_secret_basic',
        },
        'invalid_client_metadata',
      ],
      [
        { redirect_uris: ['https://a.example/cb'], grant_types: ['password'] },
        'invalid_client_metadata',
      ],
      [
        { redirect_uris: ['https://a.example/cb'], logo_uri: 'http://x/l.png' },
        'invalid_client_metadata',
      ],
    ])('refuses %j', async (body, error) => {
      await expect(service.register(body)).rejects.toMatchObject({ error });
    });
  });

  describe('authenticate', () => {
    beforeEach(() => {
      db.rows.set('public-1', { id: 'public-1', hashedSecret: null });
      db.rows.set('conf-1', {
        id: 'conf-1',
        hashedSecret: sha256Hex('s3cret'),
      });
    });

    const basic = (id: string, secret: string) =>
      `Basic ${Buffer.from(`${id}:${secret}`).toString('base64')}`;

    it('accepts a public client by id', async () => {
      await expect(
        service.authenticate({ clientId: 'public-1' }),
      ).resolves.toMatchObject({ id: 'public-1' });
    });

    it('accepts client_secret_basic and client_secret_post', async () => {
      await expect(
        service.authenticate({ authorization: basic('conf-1', 's3cret') }),
      ).resolves.toMatchObject({ id: 'conf-1' });
      await expect(
        service.authenticate({ clientId: 'conf-1', clientSecret: 's3cret' }),
      ).resolves.toMatchObject({ id: 'conf-1' });
    });

    it('refuses a wrong or missing secret with invalid_client', async () => {
      for (const creds of [
        { authorization: basic('conf-1', 'wrong') },
        { clientId: 'conf-1', clientSecret: 'wrong' },
        { clientId: 'conf-1' },
        { clientId: 'unknown' },
        {},
      ]) {
        const err = await service.authenticate(creds).catch((e) => e);
        expect(err).toBeInstanceOf(OAuthError);
        expect(err).toMatchObject({ error: 'invalid_client', status: 401 });
      }
    });

    it('refuses two authentication methods at once', async () => {
      await expect(
        service.authenticate({
          authorization: basic('conf-1', 's3cret'),
          clientSecret: 's3cret',
        }),
      ).rejects.toMatchObject({ error: 'invalid_request' });
    });
  });
});
