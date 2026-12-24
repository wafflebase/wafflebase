import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { once } from 'events';
import * as http from 'http';
import type { AddressInfo, Socket } from 'net';
import { Logger } from 'nestjs-pino';

// `main.ts` bootstraps on import. Swap the module graph for an empty one, so
// the real bootstrap runs without a database or any other service.
jest.mock('../instrument', () => ({}));
jest.mock('../app.module', () => {
  class AppModule {}
  Module({
    providers: [
      {
        provide: Logger,
        useValue: {
          log: () => {},
          error: () => {},
          warn: () => {},
          debug: () => {},
          verbose: () => {},
        },
      },
    ],
  })(AppModule);
  return { AppModule };
});

/** Go's `http.DefaultTransport.IdleConnTimeout`, which Yorkie calls with. */
const GO_IDLE_CONN_TIMEOUT_MS = 90_000;

describe('backend HTTP keep-alive', () => {
  const originalPort = process.env.PORT;
  const agent = new http.Agent({ keepAlive: true });
  let app: NestExpressApplication;
  let server: http.Server;

  beforeAll(async () => {
    process.env.PORT = '0';
    const create = jest.spyOn(NestFactory, 'create');
    await import('../main');
    app = (await create.mock.results[0].value) as NestExpressApplication;
    create.mockRestore();
    server = app.getHttpServer();
    if (!server.listening) await once(server, 'listening');
  });

  afterAll(async () => {
    agent.destroy();
    await app?.close();
    if (originalPort === undefined) delete process.env.PORT;
    else process.env.PORT = originalPort;
  });

  it('keeps an idle connection open longer than Yorkie does', async () => {
    const connected = once(server, 'connection') as Promise<[Socket]>;
    const { port } = server.address() as AddressInfo;
    const req = http.get({ host: '127.0.0.1', port, agent });
    const [res] = (await once(req, 'response')) as [http.IncomingMessage];
    res.resume();
    await once(res, 'end');

    // Node arms the idle timer on the socket once the response has finished.
    const [socket] = await connected;
    expect(socket.destroyed).toBe(false);
    expect(socket.timeout).toBeGreaterThan(GO_IDLE_CONN_TIMEOUT_MS);
  });

  it('gives an unused connection as long, within requestTimeout', () => {
    expect(server.headersTimeout).toBeGreaterThan(server.keepAliveTimeout);
    // Node checks this only for constructor options, not for assignment.
    expect(server.headersTimeout).toBeLessThan(server.requestTimeout);
  });
});
