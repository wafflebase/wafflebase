import { AUTH_WEBHOOK_METHODS, provisionYorkie } from './provision-yorkie';

const OPTIONS = {
  rpcAddr: 'http://yorkie:8080',
  adminUser: 'admin',
  adminPassword: 'pw',
  webhookBaseUrl: 'http://backend:3000',
};

function reply(status: number, body: object): Response {
  return new Response(JSON.stringify(body), { status });
}

describe('provisionYorkie', () => {
  let fetchMock: jest.SpyInstance;
  const sleep = jest.fn(() => Promise.resolve());

  beforeEach(() => {
    sleep.mockClear();
    fetchMock = jest.spyOn(globalThis, 'fetch');
  });
  afterEach(() => fetchMock.mockRestore());

  const succeed = () =>
    fetchMock
      .mockResolvedValueOnce(reply(200, { token: 'tok' }))
      .mockResolvedValueOnce(
        reply(200, { project: { id: 'p1', secretKey: 'sk' } }),
      )
      .mockResolvedValueOnce(reply(200, {}));

  it('registers both webhooks and returns the secret key', async () => {
    succeed();
    await expect(provisionYorkie({ ...OPTIONS, sleep })).resolves.toEqual({
      secretKey: 'sk',
    });

    const [url, init] = fetchMock.mock.calls[2] as [string, RequestInit];
    expect(url).toBe('http://yorkie:8080/yorkie.v1.AdminService/UpdateProject');
    expect(init.headers).toMatchObject({ authorization: 'Bearer tok' });
    expect(JSON.parse(init.body as string)).toEqual({
      id: 'p1',
      fields: {
        authWebhookUrl: 'http://backend:3000/internal/yorkie/auth',
        authWebhookMethods: { methods: AUTH_WEBHOOK_METHODS },
        eventWebhookUrl: 'http://backend:3000/internal/yorkie/events',
        eventWebhookEvents: { events: ['DocumentRootChanged'] },
      },
    });
  });

  it('returns the separate signing key of newer Yorkie versions', async () => {
    fetchMock
      .mockResolvedValueOnce(reply(200, { token: 'tok' }))
      .mockResolvedValueOnce(
        reply(200, {
          project: { id: 'p1', secretKey: 'sk', webhookSigningKey: 'wk' },
        }),
      )
      .mockResolvedValueOnce(reply(200, {}));
    await expect(provisionYorkie({ ...OPTIONS, sleep })).resolves.toEqual({
      secretKey: 'sk',
      webhookSigningKey: 'wk',
    });
  });

  it('leaves CreateRevision ungated, which would lock owners out', () => {
    expect(AUTH_WEBHOOK_METHODS).not.toContain('CreateRevision');
  });

  it('waits for a Yorkie that is still starting', async () => {
    fetchMock
      .mockRejectedValueOnce(new TypeError('fetch failed'))
      .mockResolvedValueOnce(reply(503, {}))
      .mockResolvedValueOnce(reply(404, { message: 'project not found' }));
    succeed();
    await expect(provisionYorkie({ ...OPTIONS, sleep })).resolves.toEqual({
      secretKey: 'sk',
    });
    expect(sleep).toHaveBeenCalledTimes(3);
  });

  it('stops at once on a wrong password', async () => {
    fetchMock.mockResolvedValueOnce(
      reply(401, { message: 'mismatched password' }),
    );
    await expect(provisionYorkie({ ...OPTIONS, sleep })).rejects.toThrow(
      'Yorkie LogIn failed: 401 mismatched password',
    );
    expect(sleep).not.toHaveBeenCalled();
  });

  it('gives up on a Yorkie that never answers', async () => {
    fetchMock.mockRejectedValue(new TypeError('fetch failed'));
    await expect(provisionYorkie({ ...OPTIONS, sleep })).rejects.toThrow(
      'fetch failed',
    );
  });
});
