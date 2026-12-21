import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

import {
  createBot,
  createPairingCode,
  deleteBot,
  disconnectHost,
  fetchBots,
  type BotDto,
} from '@/api/bots';
import { openDm } from '@/api/chat';
import { BotsSection } from '../bots-section';
import { hostStatus } from '../bot-status';

vi.mock('sonner', () => ({
  toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }),
}));

vi.mock('@/api/bots', () => ({
  fetchBots: vi.fn(),
  createBot: vi.fn(),
  deleteBot: vi.fn(),
  createPairingCode: vi.fn(),
  disconnectHost: vi.fn(),
}));

vi.mock('@/api/chat', () => ({ openDm: vi.fn() }));

const NOW = new Date('2026-11-28T12:00:00.000Z').getTime();
const ME = 1;

function bot(
  id: number,
  username: string,
  lastSeenAt: string | null,
  ownerId = ME,
): BotDto {
  return {
    id,
    username,
    photo: null,
    invokers: 'owner',
    owner: { id: ownerId, username: ownerId === ME ? 'me' : 'someone' },
    createdAt: '2026-11-01T00:00:00.000Z',
    lastSeenAt,
    // A bot that ever polled has the host that did.
    hosts: lastSeenAt
      ? [{ apiKeyId: `key-${id}`, name: `${username}-mac`, lastUsedAt: lastSeenAt }]
      : [],
  };
}

const NEVER = bot(10, 'drafter', null);
const LISTENING = bot(11, 'reviewer', new Date(NOW - 20_000).toISOString());
const OFFLINE = bot(12, 'triager', new Date(NOW - 5 * 60_000).toISOString());
const SOMEONE_ELSES = bot(13, 'theirs', null, 2);

function renderSection(bots: BotDto[], isOwner = false, chatEnabled = true) {
  vi.mocked(fetchBots).mockResolvedValue(bots);
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  });
  client.setQueryData(['workspaces'], [{ id: 'ws-1', slug: 'ws-1', chatEnabled }]);
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/w/ws-1/settings']}>
        <Routes>
          <Route
            path="/w/:ws/settings"
            element={<BotsSection workspaceId="ws-1" meId={ME} isOwner={isOwner} />}
          />
          <Route path="/w/:ws/chat/:channelId" element={<p>Chat opened</p>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return client;
}

/** The bots the server answers from now on, re-read at once. */
async function serverNowHas(client: QueryClient, bots: BotDto[]) {
  vi.mocked(fetchBots).mockResolvedValue(bots);
  await client.invalidateQueries();
}

/** The listen line, which renders as two unbreakable spans in one <code>. */
function listenLine(code: string) {
  return (_: string, el: Element | null) =>
    el?.tagName === 'CODE' && el.textContent === `/wafflebase:listen ${code}`;
}

function botRow(name: string): HTMLElement {
  const row = screen.getByText(name).closest('tr');
  if (!row) throw new Error(`No bot row for ${name}`);
  return row;
}

describe('hostStatus', () => {
  it('reads lastSeenAt against a 60 s window', () => {
    expect(hostStatus(null, NOW)).toEqual({
      state: 'none',
      text: 'Not connected',
    });
    expect(hostStatus(new Date(NOW - 59_000).toISOString(), NOW)).toEqual({
      state: 'listening',
      text: 'Listening',
    });
    expect(hostStatus(new Date(NOW - 5 * 60_000).toISOString(), NOW)).toEqual({
      state: 'offline',
      text: 'Offline · last seen 5 min ago',
    });
  });
});

describe('BotsSection', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(Date, 'now').mockReturnValue(NOW);
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('lists bots with their host status as text', async () => {
    renderSection([NEVER, LISTENING, OFFLINE]);

    await screen.findByText('drafter');
    expect(within(botRow('drafter')).getByText('Not connected')).toBeTruthy();
    expect(within(botRow('reviewer')).getByText('Listening')).toBeTruthy();
    expect(
      within(botRow('triager')).getByText('Offline · last seen 5 min ago'),
    ).toBeTruthy();
    // The status is announced as it changes.
    expect(
      within(botRow('reviewer'))
        .getByText('Listening')
        .closest("[aria-live='polite']"),
    ).toBeTruthy();
    expect(within(botRow('drafter')).getByText('Bot')).toBeTruthy();
  });

  // `User.botOwnerId` is `onDelete: SetNull`: a bot whose owner's account
  // was deleted comes back with no owner, and the table must still render.
  it('renders a bot whose owner is gone', async () => {
    renderSection([{ ...NEVER, owner: null }]);
    await screen.findByText('drafter');
    expect(within(botRow('drafter')).getByText('—')).toBeTruthy();
    expect(
      within(botRow('drafter')).queryByRole('button', { name: /delete/i }),
    ).toBeNull();
  });

  it('says so when there are no bots', async () => {
    renderSection([]);
    expect(await screen.findByText(/No bots yet/)).toBeTruthy();
  });

  it('creates a bot, then shows the one line to run and what it needs', async () => {
    vi.mocked(createBot).mockResolvedValue(bot(20, 'helper', null));
    vi.mocked(createPairingCode).mockResolvedValue({
      code: 'ABCD-EFGH',
      expiresAt: new Date(NOW + 10 * 60_000).toISOString(),
    });
    const client = renderSection([]);

    await userEvent.click(
      await screen.findByRole('button', { name: /New bot/ }),
    );
    const dialog = await screen.findByRole('dialog');
    // Only "Just me" is available in this release.
    expect(
      within(dialog)
        .getByRole('radio', { name: /Just me/ })
        .getAttribute('aria-checked'),
    ).toBe('true');
    expect(
      within(dialog).getByRole('radio', { name: /Any member/ }),
    ).toHaveProperty('disabled', true);
    expect(within(dialog).getByText('Available with team bots')).toBeTruthy();

    await userEvent.type(within(dialog).getByLabelText('Bot name'), 'helper');
    vi.mocked(fetchBots).mockResolvedValue([bot(20, 'helper', null)]);
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Create' }),
    );

    await waitFor(() =>
      expect(vi.mocked(createBot)).toHaveBeenCalledWith('ws-1', 'helper'),
    );
    await waitFor(() =>
      expect(vi.mocked(createPairingCode)).toHaveBeenCalledWith('ws-1', 20),
    );

    const connect = await screen.findByRole('dialog', {
      name: /Connect helper/,
    });
    expect(
      await within(connect).findByText(listenLine('ABCD-EFGH')),
    ).toBeTruthy();
    expect(within(connect).getByText('Expires in 10:00.')).toBeTruthy();
    expect(within(connect).getByText(/Wafflebase plugin in Claude Code/)).toBeTruthy();
    expect(
      within(connect).getByRole('link', { name: /Setup guide/ }).getAttribute('href'),
    ).toBe('https://wafflebase.io/docs/developers/bots');
    // Scripts are folded away and say no runner ships yet.
    expect(within(connect).getByText('Pair a script instead')).toBeTruthy();
    expect(
      within(connect).getByText(/wafflebase( --server \S+)? agent pair ABCD-EFGH/),
    ).toBeTruthy();
    expect(within(connect).getByText(/no always-on runner yet/)).toBeTruthy();

    // Copy takes the whole line and says so on the button.
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });
    await userEvent.click(within(connect).getByRole('button', { name: 'Copy' }));
    expect(writeText).toHaveBeenCalledWith('/wafflebase:listen ABCD-EFGH');
    expect(await within(connect).findByRole('button', { name: 'Copied' })).toBeTruthy();

    vi.mocked(createPairingCode).mockResolvedValue({
      code: 'WXYZ-2345',
      expiresAt: new Date(NOW + 10 * 60_000).toISOString(),
    });
    await userEvent.click(
      within(connect).getByRole('button', { name: 'New code' }),
    );
    expect(
      await within(connect).findByText(listenLine('WXYZ-2345')),
    ).toBeTruthy();

    // The code is redeemed: paired, waiting for the approval in Claude Code…
    const paired = {
      ...bot(20, 'helper', null),
      hosts: [{ apiKeyId: 'key-new', name: 'MacBook', lastUsedAt: null }],
    };
    await serverNowHas(client, [paired]);
    expect(
      await within(connect).findByText(/Paired with MacBook\. Waiting for it to start listening/),
    ).toBeTruthy();
    // …then listening, and the next step is to talk to it.
    const seen = new Date(NOW - 1_000).toISOString();
    await serverNowHas(client, [
      { ...paired, lastSeenAt: seen, hosts: [{ ...paired.hosts[0], lastUsedAt: seen }] },
    ]);
    expect(
      await within(connect).findByText('helper is listening on MacBook.'),
    ).toBeTruthy();
    vi.mocked(openDm).mockResolvedValue({ id: 'dm-1' } as never);
    await userEvent.click(
      within(connect).getByRole('button', { name: 'Message helper' }),
    );
    await waitFor(() => expect(vi.mocked(openDm)).toHaveBeenCalledWith('ws-1', [20]));
    expect(await screen.findByText('Chat opened')).toBeTruthy();
  });

  // Review round 1: a failed mint once wedged every later Connect.
  it('recovers from a failed pairing code instead of loading forever', async () => {
    vi.mocked(createPairingCode).mockRejectedValueOnce(new Error('boom'));
    renderSection([NEVER, bot(14, 'other', null)]);
    await userEvent.click(
      await screen.findByRole('button', { name: 'Connect drafter' }),
    );
    const connect = await screen.findByRole('dialog', { name: /Connect drafter/ });
    expect(await within(connect).findByRole('alert')).toBeTruthy();
    expect(vi.mocked(createPairingCode)).toHaveBeenCalledTimes(1);

    await userEvent.keyboard('{Escape}');
    vi.mocked(createPairingCode).mockResolvedValue({
      code: 'ABCD-EFGH',
      expiresAt: new Date(NOW + 10 * 60_000).toISOString(),
    });
    await userEvent.click(screen.getByRole('button', { name: 'Connect other' }));
    const next = await screen.findByRole('dialog', { name: /Connect other/ });
    expect(await within(next).findByText(listenLine('ABCD-EFGH'))).toBeTruthy();
  });

  // Review round 2: a late answer once showed one bot's code under another.
  it('drops a code minted for a bot the dialog has moved away from', async () => {
    let answerFirst!: (code: { code: string; expiresAt: string }) => void;
    const expiresAt = new Date(NOW + 10 * 60_000).toISOString();
    vi.mocked(createPairingCode)
      .mockImplementationOnce(() => new Promise((resolve) => (answerFirst = resolve)))
      .mockResolvedValueOnce({ code: 'BBBB-BBBB', expiresAt });
    renderSection([NEVER, bot(14, 'other', null)]);
    await userEvent.click(
      await screen.findByRole('button', { name: 'Connect drafter' }),
    );
    await screen.findByRole('dialog', { name: /Connect drafter/ });
    await userEvent.keyboard('{Escape}');
    await userEvent.click(screen.getByRole('button', { name: 'Connect other' }));
    const connect = await screen.findByRole('dialog', { name: /Connect other/ });
    answerFirst({ code: 'AAAA-AAAA', expiresAt });
    expect(await within(connect).findByText(listenLine('BBBB-BBBB'))).toBeTruthy();
    expect(within(connect).queryByText(listenLine('AAAA-AAAA'))).toBeNull();
  });

  // PR review: a DM answered after the dialog was dismissed must not
  // close another bot's dialog and navigate away.
  it('ignores a Message answer once its dialog is dismissed', async () => {
    let answer!: (c: { id: string }) => void;
    vi.mocked(openDm).mockImplementationOnce(
      () => new Promise((resolve) => (answer = resolve as never)),
    );
    vi.mocked(createPairingCode).mockResolvedValue({
      code: 'ABCD-EFGH',
      expiresAt: new Date(NOW + 10 * 60_000).toISOString(),
    });
    renderSection([LISTENING, bot(14, 'other', null)]);
    await userEvent.click(await screen.findByRole('button', { name: 'Connect reviewer' }));
    const first = await screen.findByRole('dialog', { name: /Connect reviewer/ });
    await userEvent.click(within(first).getByRole('button', { name: 'Message reviewer' }));
    await userEvent.keyboard('{Escape}');
    await userEvent.click(screen.getByRole('button', { name: 'Connect other' }));
    await screen.findByRole('dialog', { name: /Connect other/ });
    answer({ id: 'dm-1' });
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.getByRole('dialog', { name: /Connect other/ })).toBeTruthy();
    expect(screen.queryByText('Chat opened')).toBeNull();
  });

  // PR review: reopening the same bot is a new session too.
  it('ignores a Message answer once the same bot was reopened', async () => {
    let answer!: (c: { id: string }) => void;
    vi.mocked(openDm).mockImplementationOnce(
      () => new Promise((resolve) => (answer = resolve as never)),
    );
    renderSection([LISTENING]);
    await userEvent.click(await screen.findByRole('button', { name: 'Connect reviewer' }));
    const first = await screen.findByRole('dialog', { name: /Connect reviewer/ });
    await userEvent.click(within(first).getByRole('button', { name: 'Message reviewer' }));
    await userEvent.keyboard('{Escape}');
    await userEvent.click(screen.getByRole('button', { name: 'Connect reviewer' }));
    await screen.findByRole('dialog', { name: /Connect reviewer/ });
    answer({ id: 'dm-1' });
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.getByRole('dialog', { name: /Connect reviewer/ })).toBeTruthy();
    expect(screen.queryByText('Chat opened')).toBeNull();
  });

  it('says so when the bot it is open for was deleted', async () => {
    const client = renderSection([NEVER]);
    vi.mocked(createPairingCode).mockImplementation(() => new Promise(() => undefined));
    await userEvent.click(await screen.findByRole('button', { name: 'Connect drafter' }));
    const connect = await screen.findByRole('dialog', { name: /Connect drafter/ });
    await serverNowHas(client, []);
    expect(await within(connect).findByText(/no longer exists/)).toBeTruthy();
  });

  // PR review: deletion must also replace a code already on screen.
  it('replaces a shown code once the bot is deleted', async () => {
    vi.mocked(createPairingCode).mockResolvedValue({
      code: 'ABCD-EFGH',
      expiresAt: new Date(NOW + 10 * 60_000).toISOString(),
    });
    const client = renderSection([NEVER]);
    await userEvent.click(await screen.findByRole('button', { name: 'Connect drafter' }));
    const connect = await screen.findByRole('dialog', { name: /Connect drafter/ });
    expect(await within(connect).findByText(listenLine('ABCD-EFGH'))).toBeTruthy();
    await serverNowHas(client, []);
    expect(await within(connect).findByText(/no longer exists/)).toBeTruthy();
    expect(within(connect).queryByText(listenLine('ABCD-EFGH'))).toBeNull();
  });

  it('ages a host to Offline without a re-read succeeding', async () => {
    // Capture the status clock's tick instead of faking every timer.
    const ticks: (() => void)[] = [];
    const realSetInterval = window.setInterval;
    vi.spyOn(window, 'setInterval').mockImplementation(((fn: () => void, ms?: number) => {
      if (ms === 30_000) ticks.push(fn);
      return realSetInterval(() => undefined, 1e9);
    }) as typeof window.setInterval);
    const listening = bot(15, 'worker', new Date(NOW - 20_000).toISOString());
    renderSection([listening]);
    await screen.findByText('worker');
    expect(within(botRow('worker')).getByText('Listening')).toBeTruthy();

    vi.mocked(fetchBots).mockRejectedValue(new Error('down'));
    vi.mocked(Date.now).mockReturnValue(NOW + 60_000);
    act(() => ticks.forEach((tick) => tick()));
    expect(within(botRow('worker')).getByText(/Offline/)).toBeTruthy();
  });

  it('offers a retry when the bot it opened for cannot be read', async () => {
    renderSection([]);
    await screen.findByText(/No bots yet/);
    vi.mocked(createBot).mockResolvedValue(bot(20, 'helper', null));
    vi.mocked(fetchBots).mockRejectedValue(new Error('down'));
    await userEvent.click(screen.getByRole('button', { name: /New bot/ }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.type(within(dialog).getByLabelText('Bot name'), 'helper');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create' }));
    const connect = await screen.findByRole('dialog', { name: /Connect/ });
    expect(await within(connect).findByText("Couldn't load this bot.")).toBeTruthy();
    vi.mocked(fetchBots).mockResolvedValue([bot(20, 'helper', null)]);
    vi.mocked(createPairingCode).mockResolvedValue({
      code: 'ABCD-EFGH',
      expiresAt: new Date(NOW + 10 * 60_000).toISOString(),
    });
    await userEvent.click(within(connect).getByRole('button', { name: 'Try again' }));
    expect(await within(connect).findByText(listenLine('ABCD-EFGH'))).toBeTruthy();
  });

  it('opens Connect on a listening bot without minting a code', async () => {
    vi.mocked(createPairingCode).mockResolvedValue({
      code: 'ABCD-EFGH',
      expiresAt: new Date(NOW + 10 * 60_000).toISOString(),
    });
    renderSection([LISTENING]);
    await userEvent.click(
      await screen.findByRole('button', { name: 'Connect reviewer' }),
    );
    const connect = await screen.findByRole('dialog', { name: /Connect reviewer/ });
    expect(within(connect).getByText('reviewer is listening.')).toBeTruthy();
    expect(vi.mocked(createPairingCode)).not.toHaveBeenCalled();
    await userEvent.click(
      within(connect).getByRole('button', { name: 'Connect another host' }),
    );
    expect(
      await within(connect).findByText(listenLine('ABCD-EFGH')),
    ).toBeTruthy();
    // A host that listened before resumes by name.
    expect(within(connect).getByText('/wafflebase:listen reviewer')).toBeTruthy();
  });

  it('lists each host under its bot and disconnects one after asking', async () => {
    vi.mocked(disconnectHost).mockResolvedValue(undefined);
    renderSection([OFFLINE]);
    const host = await screen.findByText('triager-mac');
    const row = host.closest('tr')!;
    expect(within(row).getByText('Offline · last seen 5 min ago')).toBeTruthy();

    await userEvent.click(
      within(row).getByRole('button', { name: 'Disconnect triager-mac from triager' }),
    );
    expect(vi.mocked(disconnectHost)).not.toHaveBeenCalled();
    const dialog = await screen.findByRole('dialog', { name: /Disconnect triager-mac/ });
    expect(within(dialog).getByText(/other hosts keep running/)).toBeTruthy();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Disconnect' }));
    await waitFor(() =>
      expect(vi.mocked(disconnectHost)).toHaveBeenCalledWith('ws-1', OFFLINE.id, 'key-12'),
    );
  });

  it('refuses a name the server would', async () => {
    renderSection([]);
    await userEvent.click(
      await screen.findByRole('button', { name: /New bot/ }),
    );
    const dialog = await screen.findByRole('dialog');
    await userEvent.type(
      within(dialog).getByLabelText('Bot name'),
      'Helper Bot',
    );
    expect(
      within(dialog).getByRole('button', { name: 'Create' }),
    ).toHaveProperty('disabled', true);
  });

  it('asks before deleting, naming the bot', async () => {
    vi.mocked(deleteBot).mockResolvedValue(undefined);
    renderSection([NEVER]);

    await userEvent.click(
      within(await waitFor(() => botRow('drafter'))).getByRole('button', {
        name: 'Delete drafter',
      }),
    );
    expect(vi.mocked(deleteBot)).not.toHaveBeenCalled();
    const dialog = await screen.findByRole('dialog', {
      name: /Delete drafter/,
    });
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Delete' }),
    );
    await waitFor(() =>
      expect(vi.mocked(deleteBot)).toHaveBeenCalledWith('ws-1', NEVER.id),
    );
  });

  it('offers Connect and Delete only for bots the viewer manages', async () => {
    renderSection([NEVER, SOMEONE_ELSES]);
    await screen.findByText('theirs');
    expect(
      within(botRow('theirs')).queryByRole('button', { name: /Delete/ }),
    ).toBeNull();
    expect(
      within(botRow('drafter')).getByRole('button', { name: /Delete/ }),
    ).toBeTruthy();
  });

  it('lets a workspace owner manage every bot', async () => {
    renderSection([SOMEONE_ELSES], true);
    await screen.findByText('theirs');
    expect(
      within(botRow('theirs')).getByRole('button', { name: 'Delete theirs' }),
    ).toBeTruthy();
  });
});
