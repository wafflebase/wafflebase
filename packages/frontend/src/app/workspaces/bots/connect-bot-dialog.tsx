import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { Check, Copy, ExternalLink } from 'lucide-react';

import {
  createPairingCode,
  fetchBots,
  type BotDto,
  type PairingCode,
} from '@/api/bots';
import { isAuthExpiredError } from '@/api/auth';
import { userFacingError } from '@/api/http-error';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Skeleton } from '@/components/ui/skeleton';
import { useOpenDm } from '@/components/chat/use-chat';
import { CLI_DEFAULT_SERVER, apiServer } from '../cli-server';
import { botStatus, connectPollMs, hostStatus } from './bot-status';
import { botsQueryKey } from './use-workspace-bots';

/** Where the bot setup guide lives; self-hosted images ship no docs site. */
export const BOTS_GUIDE_URL = 'https://wafflebase.io/docs/developers/bots';

/** How long "Copied" stays on the copy button. */
const COPIED_MS = 2_000;

/** The shell line that pairs a scripted host, with `--server` off-default. */
function scriptPairCommand(code: string): string {
  const server = apiServer();
  const flag = server === CLI_DEFAULT_SERVER ? '' : ` --server ${server}`;
  return `wafflebase${flag} agent pair ${code}`;
}

/** `m:ss` left on a code, never below zero. */
function countdown(expiresAt: string, now: number): string {
  const left = Math.max(
    0,
    Math.ceil((new Date(expiresAt).getTime() - now) / 1000),
  );
  return `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`;
}

/** A clock that ticks once a second while `on`. */
function useNow(on: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!on) return;
    setNow(Date.now());
    const id = window.setInterval(() => setNow(Date.now()), 1_000);
    return () => window.clearInterval(id);
  }, [on]);
  return now;
}

/**
 * Connect a bot to a host. Three moments, one at a time:
 *
 * - **Listening** — a host already answers: say so, offer to message the bot,
 *   and mint a code only when asked to connect another host.
 * - **Code** — the one line to run in Claude Code, its countdown, and what it
 *   needs; pairing from a script is folded away, since no always-on runner
 *   ships yet.
 * - **Paired** — a new host redeemed the code: waiting for its first poll
 *   (the approval in Claude Code), then listening.
 *
 * The dialog re-reads the bots while it waits for a host, and stops once the
 * new one listens.
 */
export function ConnectBotDialog({
  workspaceId,
  botId,
  onClose,
}: {
  workspaceId: string;
  /** The bot to connect; null closes the dialog. */
  botId: number | null;
  onClose: () => void;
}) {
  const navigate = useNavigate();
  const [code, setCode] = useState<PairingCode | null>(null);
  // The hosts the bot had when this code was minted: a host outside it is
  // the one the code paired.
  const [knownHosts, setKnownHosts] = useState<Set<string> | null>(null);
  const [copied, setCopied] = useState(false);
  // The bot whose code could not be minted: no automatic retry for it (that
  // would loop), but opening another bot — or this one again — starts over.
  const [failedFor, setFailedFor] = useState<number | null>(null);

  const {
    data: bots,
    isError: botsFailed,
    isFetching: botsFetching,
    dataUpdatedAt: botsReadAt,
    refetch: refetchBots,
  } = useQuery<BotDto[]>({
    queryKey: botsQueryKey(workspaceId),
    queryFn: () => fetchBots(workspaceId),
    refetchInterval: (query) =>
      connectPollMs(
        query.state.data?.find((b) => b.id === botId),
        !!code,
        knownHosts,
      ),
  });
  const bot = bots?.find((b) => b.id === botId);
  // Each opening of the dialog is a session. A request answered after its
  // session ended — the dialog closed, or reopened, even for the same
  // bot — belongs to that old session and is dropped.
  const sessionRef = useRef(0);
  useEffect(() => {
    sessionRef.current += 1;
  }, [botId]);

  const pairMutation = useMutation({
    mutationFn: ({ id }: { id: number; session: number }) =>
      createPairingCode(workspaceId, id),
    onSuccess: (minted, { id, session }) => {
      if (session !== sessionRef.current) return;
      const minting = bots?.find((b) => b.id === id);
      setKnownHosts(new Set(minting?.hosts.map((h) => h.apiKeyId) ?? []));
      setCode(minted);
      setCopied(false);
    },
    onError: (err: Error, { id, session }) => {
      if (session !== sessionRef.current) return;
      setFailedFor(id);
      if (isAuthExpiredError(err)) return;
      toast.error(userFacingError(err, "Couldn't create a pairing code"));
    },
  });

  // Through the chat hook, so the channel list learns of a new DM.
  const dmMutation = useOpenDm(workspaceId);
  const mint = (id: number) =>
    pairMutation.mutate({ id, session: sessionRef.current });
  const messageBot = (id: number) => {
    const session = sessionRef.current;
    dmMutation.mutate([id], {
      onSuccess: (channel) => {
        // The dialog was dismissed (or reopened) meanwhile.
        if (session !== sessionRef.current) return;
        onClose();
        navigate(`/w/${workspaceId}/chat/${channel.id}`);
      },
      onError: (err: Error) => {
        if (isAuthExpiredError(err)) return;
        toast.error(userFacingError(err, "Couldn't open the conversation"));
      },
    });
  };

  // Opening the dialog: a bot nobody listens for gets a code at once; one
  // already listening gets none until another host is asked for.
  const [openedFor, setOpenedFor] = useState<number | null>(null);
  // When this session opened: a bot list read after it that lacks the bot
  // means the bot is gone, not just not loaded yet.
  const [openedAt, setOpenedAt] = useState(0);
  if (botId !== openedFor) {
    setOpenedFor(botId);
    setOpenedAt(Date.now());
    setCode(null);
    setKnownHosts(null);
    setCopied(false);
    setFailedFor(null);
  }
  const listeningNow = !!bot && botStatus(bot).state === 'listening';
  const needsCode =
    botId !== null &&
    !!bot &&
    !listeningNow &&
    !code &&
    !pairMutation.isPending &&
    failedFor !== botId;
  useEffect(() => {
    if (needsCode) mint(botId);
    // `pairMutation` is stable enough: re-running on its identity would mint
    // twice.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [needsCode, botId]);

  const now = useNow(!!code);
  const expired = !!code && new Date(code.expiresAt).getTime() <= now;
  // Codes minted earlier may have paired hosts too: one that listens wins.
  const freshHosts = code
    ? (bot?.hosts.filter((h) => knownHosts && !knownHosts.has(h.apiKeyId)) ??
      [])
    : [];
  const pairedHost =
    freshHosts.find(
      (h) => hostStatus(h.lastUsedAt, now).state === 'listening',
    ) ?? freshHosts[0];
  const pairedListening =
    !!pairedHost &&
    hostStatus(pairedHost.lastUsedAt, now).state === 'listening';
  const listenLine = code ? `/wafflebase:listen ${code.code}` : '';
  const name = bot?.username ?? '';
  const hadHosts = !!bot && bot.hosts.length > 0;

  useEffect(() => {
    if (!copied) return;
    const id = window.setTimeout(() => setCopied(false), COPIED_MS);
    return () => window.clearTimeout(id);
  }, [copied]);

  const copyLine = () => {
    void navigator.clipboard.writeText(listenLine).then(
      () => setCopied(true),
      () => toast.error("Couldn't copy. Select the line and copy it."),
    );
  };

  const messageButton = (
    <Button
      type="button"
      disabled={!bot || dmMutation.isPending}
      onClick={() => bot && messageBot(bot.id)}
    >
      Message {name}
    </Button>
  );

  // What the dialog is showing, in the order the moments happen.
  const view:
    | 'listening'
    | 'paired'
    | 'code'
    | 'failed'
    | 'unknown'
    | 'gone'
    | 'loading' =
    // A deletion confirmed by a read after this session opened wins over
    // everything, a code already on screen included: it can no longer pair.
    !bot && !botsFetching && !botsFailed && !!bots && botsReadAt >= openedAt
      ? 'gone'
      : pairedListening || (listeningNow && !code && !pairMutation.isPending)
        ? 'listening'
        : pairedHost
          ? 'paired'
          : code
            ? 'code'
            : failedFor === botId && !pairMutation.isPending
              ? 'failed'
              : !bot && botsFailed && !botsFetching
                ? 'unknown'
                : 'loading';

  return (
    <Dialog
      open={botId !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Connect {name}</DialogTitle>
          <DialogDescription>
            {view === 'listening' || view === 'paired'
              ? `${name} answers when its owner mentions it or writes to it.`
              : 'Run this in the Claude Code session that will answer as the bot. The code works once.'}
          </DialogDescription>
        </DialogHeader>

        {view === 'listening' && (
          <div className="flex items-start gap-2 rounded-md border p-3 text-sm">
            <Check
              className="mt-0.5 h-4 w-4 shrink-0 text-success"
              aria-hidden="true"
            />
            <p role="status">
              {pairedHost
                ? `${name} is listening on ${pairedHost.name}.`
                : `${name} is listening.`}
            </p>
          </div>
        )}

        {view === 'paired' && pairedHost && (
          <p role="status" className="rounded-md border p-3 text-sm">
            Paired with {pairedHost.name}. Waiting for it to start listening…
          </p>
        )}

        {view === 'code' && code && (
          <div className="space-y-3">
            <div className="flex items-center gap-2 rounded-md border bg-muted py-2 pr-2 pl-3">
              {/* Wraps only between the command and the code: a code split
                  across lines is a code misread. */}
              <code className="min-w-0 flex-1 font-mono text-base font-semibold">
                <span className="whitespace-nowrap">/wafflebase:listen</span>{' '}
                <span className="whitespace-nowrap">{code.code}</span>
              </code>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={expired}
                onClick={copyLine}
                className="shrink-0"
              >
                {copied ? (
                  <Check className="h-4 w-4" aria-hidden="true" />
                ) : (
                  <Copy className="h-4 w-4" aria-hidden="true" />
                )}
                {copied ? 'Copied' : 'Copy'}
              </Button>
            </div>
            <p className="text-sm text-muted-foreground" aria-live="polite">
              {expired
                ? 'This code has expired. Get a new one.'
                : `Expires in ${countdown(code.expiresAt, now)}.`}
            </p>
            <p className="text-sm text-muted-foreground">
              Needs the Wafflebase plugin in Claude Code and the{' '}
              <code className="font-mono text-xs">wafflebase</code> CLI signed
              in to {apiServer()}.{' '}
              <a
                href={BOTS_GUIDE_URL}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 underline underline-offset-4"
              >
                Setup guide
                <ExternalLink className="h-3 w-3" aria-hidden="true" />
              </a>
            </p>
            {hadHosts && (
              <p className="text-sm text-muted-foreground">
                A session that listened before resumes with{' '}
                <code className="font-mono text-xs">
                  /wafflebase:listen {name}
                </code>
                , no code needed.
              </p>
            )}
            <details className="text-sm">
              <summary className="cursor-pointer text-muted-foreground">
                Pair a script instead
              </summary>
              <div className="mt-2 space-y-2">
                <pre className="rounded-md border bg-muted p-3 font-mono text-xs whitespace-pre-wrap">
                  {scriptPairCommand(code.code)}
                </pre>
                <p className="text-muted-foreground">
                  There is no always-on runner yet. A paired script answers with{' '}
                  <code className="font-mono text-xs">
                    wafflebase agent next
                  </code>
                  , <code className="font-mono text-xs">reply</code> and{' '}
                  <code className="font-mono text-xs">complete</code>.
                </p>
              </div>
            </details>
          </div>
        )}

        {view === 'failed' && (
          <p role="alert" className="rounded-md border p-3 text-sm">
            Couldn't create a pairing code. Try again with New code.
          </p>
        )}

        {/* The bot list could not be read, so the bot is not known yet (a
            new bot, right after Create). The table's retry is behind this. */}
        {view === 'unknown' && (
          <div
            role="alert"
            className="flex items-center justify-between gap-3 rounded-md border p-3 text-sm"
          >
            <span>Couldn't load this bot.</span>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void refetchBots()}
            >
              Try again
            </Button>
          </div>
        )}

        {view === 'gone' && (
          <p role="alert" className="rounded-md border p-3 text-sm">
            This bot no longer exists. Someone deleted it.
          </p>
        )}

        {view === 'loading' && (
          <div className="space-y-2" aria-busy="true">
            <Skeleton className="h-12 w-full" />
            <Skeleton className="h-4 w-1/2" />
          </div>
        )}

        <DialogFooter>
          {view === 'listening' ? (
            <>
              <Button
                type="button"
                variant="outline"
                disabled={!bot || pairMutation.isPending}
                onClick={() => bot && mint(bot.id)}
              >
                Connect another host
              </Button>
              {messageButton}
            </>
          ) : (
            <>
              <Button
                type="button"
                variant="outline"
                disabled={!bot || pairMutation.isPending}
                onClick={() => bot && mint(bot.id)}
              >
                New code
              </Button>
              <Button type="button" onClick={onClose}>
                Done
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
