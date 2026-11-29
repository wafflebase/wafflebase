import { FormEvent, Fragment, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Monitor, Plus, Trash2 } from 'lucide-react';

import {
  createBot,
  deleteBot,
  disconnectHost,
  fetchBots,
  type BotDto,
  type BotHost,
} from '@/api/bots';
import { isAuthExpiredError } from '@/api/auth';
import { userFacingError } from '@/api/http-error';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { cn } from '@/lib/utils';
import {
  BOT_NAME_PATTERN,
  BOTS_SECTION_ID,
  botStatus,
  hostStatus,
} from './bot-status';
import { ConnectBotDialog } from './connect-bot-dialog';
import {
  BOTS_REFRESH_MS,
  botsQueryKey,
  useBotsClock,
} from './use-workspace-bots';

/** A host's own line: it has polled, or only redeemed its code so far. */
function hostLine(
  host: BotHost,
  now: number,
): { text: string; listening: boolean } {
  if (!host.lastUsedAt)
    return { text: 'Paired, not listening yet', listening: false };
  const status = hostStatus(host.lastUsedAt, now);
  return { text: status.text, listening: status.state === 'listening' };
}

/** The host a Disconnect confirmation is open for. */
type HostToDisconnect = { bot: BotDto; host: BotHost };

/**
 * Workspace settings section for bot members: create one, connect it to a
 * host with a pairing code, see each host and whether it listens,
 * disconnect a host, delete the bot.
 *
 * Any member may create a bot; its owner and workspace owners manage it
 * (docs/design/chat.md § Bot Members). `workspaceId` is the real id.
 * A bot is a workspace member, so creating or deleting one calls
 * `onMembersChanged` for the page to re-read its member list.
 */
export function BotsSection({
  workspaceId,
  meId,
  isOwner,
  onMembersChanged,
}: {
  workspaceId: string;
  meId: number | undefined;
  isOwner: boolean;
  onMembersChanged?: () => void;
}) {
  const queryClient = useQueryClient();
  const queryKey = botsQueryKey(workspaceId);
  const [createOpen, setCreateOpen] = useState(false);
  const [name, setName] = useState('');
  const [connectingId, setConnectingId] = useState<number | null>(null);
  const [botToDelete, setBotToDelete] = useState<BotDto | null>(null);
  const [hostToDisconnect, setHostToDisconnect] =
    useState<HostToDisconnect | null>(null);

  const {
    data: bots = [],
    isLoading,
    isError,
    refetch,
    isFetching,
    dataUpdatedAt,
  } = useQuery<BotDto[]>({
    queryKey,
    queryFn: () => fetchBots(workspaceId),
    // Status ages with time: re-read while any bot has a host, and judge it
    // on a clock that keeps going when a re-read fails.
    refetchInterval: (query) =>
      query.state.data?.some((b) => b.hosts.length > 0)
        ? BOTS_REFRESH_MS
        : false,
  });
  const hasHosts = bots.some((b) => b.hosts.length > 0);
  const tick = useBotsClock(hasHosts);
  const now = Math.max(dataUpdatedAt, tick);

  const canManage = (bot: BotDto) => isOwner || bot.owner?.id === meId;

  const createMutation = useMutation({
    mutationFn: (botName: string) => createBot(workspaceId, botName),
    onSuccess: (bot) => {
      void queryClient.invalidateQueries({ queryKey });
      onMembersChanged?.();
      setCreateOpen(false);
      setName('');
      setConnectingId(bot.id);
    },
    onError: (err: Error) => {
      // The login redirect is already under way; this would be noise.
      if (isAuthExpiredError(err)) return;
      toast.error(userFacingError(err, "Couldn't create the bot"));
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (botId: number) => deleteBot(workspaceId, botId),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey });
      onMembersChanged?.();
      setBotToDelete(null);
      toast.success('Bot deleted');
    },
    onError: (err: Error) => {
      // The login redirect is already under way; this would be noise.
      if (isAuthExpiredError(err)) return;
      toast.error(userFacingError(err, "Couldn't delete the bot"));
    },
  });

  const disconnectMutation = useMutation({
    mutationFn: ({ bot, host }: HostToDisconnect) =>
      disconnectHost(workspaceId, bot.id, host.apiKeyId),
    onSuccess: (_void, { bot, host }) => {
      void queryClient.invalidateQueries({ queryKey });
      setHostToDisconnect(null);
      toast.success(`${host.name} disconnected from ${bot.username}`);
    },
    onError: (err: Error) => {
      // The login redirect is already under way; this would be noise.
      if (isAuthExpiredError(err)) return;
      toast.error(userFacingError(err, "Couldn't disconnect the host"));
    },
  });

  const trimmed = name.trim();
  const nameValid = BOT_NAME_PATTERN.test(trimmed);

  return (
    <section id={BOTS_SECTION_ID} className="scroll-mt-4 space-y-2">
      <div className="flex flex-col items-start gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-lg font-semibold">Bots</h2>
          <p className="text-sm text-muted-foreground">
            Members that answer when you mention them in chat, run by a Claude
            Code session or a server you connect.
          </p>
        </div>
        {/* Outline, like Data sources: "Create invite link" stays the
            page's one primary action (DESIGN.md, the One Accent Rule). */}
        <Button
          size="sm"
          variant="outline"
          onClick={() => setCreateOpen(true)}
          className="flex shrink-0 items-center gap-2"
        >
          <Plus className="h-4 w-4" />
          New bot
        </Button>
      </div>

      {isLoading ? (
        <div className="space-y-3 rounded-md border p-4">
          <Skeleton className="h-4 w-1/2" />
          <Skeleton className="h-4 w-3/4" />
        </div>
      ) : isError ? (
        <p className="text-sm text-muted-foreground">
          Couldn't load bots.{' '}
          <Button
            variant="link"
            size="sm"
            className="h-auto p-0"
            disabled={isFetching}
            onClick={() => void refetch()}
          >
            Try again
          </Button>
        </p>
      ) : bots.length > 0 ? (
        <div className="rounded-md border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Name</TableHead>
                <TableHead>Owner</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {bots.map((bot) => {
                const status = botStatus(bot, now);
                return (
                  <Fragment key={bot.id}>
                    <TableRow>
                      <TableCell>
                        <span className="inline-flex items-center gap-2">
                          {bot.username}
                          <Badge variant="outline">Bot</Badge>
                        </span>
                      </TableCell>
                      <TableCell className="text-sm text-muted-foreground">
                        {!bot.owner
                          ? '—'
                          : bot.owner.id === meId
                            ? 'You'
                            : bot.owner.username}
                      </TableCell>
                      <TableCell
                        aria-live="polite"
                        className={cn(
                          'text-sm',
                          status.state === 'listening'
                            ? 'text-success'
                            : 'text-muted-foreground',
                        )}
                      >
                        {status.text}
                      </TableCell>
                      <TableCell className="space-x-1 text-right">
                        {canManage(bot) && (
                          <>
                            <Button
                              variant="ghost"
                              size="sm"
                              aria-label={`Connect ${bot.username}`}
                              onClick={() => setConnectingId(bot.id)}
                            >
                              Connect
                            </Button>
                            <Button
                              variant="ghost"
                              size="sm"
                              className="text-destructive hover:text-destructive"
                              aria-label={`Delete ${bot.username}`}
                              onClick={() => setBotToDelete(bot)}
                            >
                              <Trash2 className="h-4 w-4" />
                            </Button>
                          </>
                        )}
                      </TableCell>
                    </TableRow>
                    {/* One row per paired machine, under its bot: what is
                    listening, and the one way to cut a machine off. */}
                    {bot.hosts.map((host) => {
                      const line = hostLine(host, now);
                      return (
                        <TableRow
                          key={host.apiKeyId}
                          className="hover:bg-transparent"
                        >
                          <TableCell className="pl-8">
                            <span className="inline-flex items-center gap-2 text-sm text-muted-foreground">
                              <Monitor
                                className="h-3.5 w-3.5 shrink-0"
                                aria-hidden="true"
                              />
                              <span className="sr-only">Host </span>
                              {host.name}
                            </span>
                          </TableCell>
                          <TableCell />
                          <TableCell
                            className={cn(
                              'text-sm',
                              line.listening
                                ? 'text-success'
                                : 'text-muted-foreground',
                            )}
                          >
                            {line.text}
                          </TableCell>
                          <TableCell className="text-right">
                            {canManage(bot) && (
                              <Button
                                variant="ghost"
                                size="sm"
                                aria-label={`Disconnect ${host.name} from ${bot.username}`}
                                onClick={() =>
                                  setHostToDisconnect({ bot, host })
                                }
                              >
                                Disconnect
                              </Button>
                            )}
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </Fragment>
                );
              })}
            </TableBody>
          </Table>
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">
          No bots yet. Create one, connect it, and mention it in a channel.
        </p>
      )}

      {/* New bot */}
      <Dialog
        open={createOpen}
        onOpenChange={(open) => {
          setCreateOpen(open);
          if (!open) setName('');
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>New bot</DialogTitle>
            <DialogDescription>
              A bot is a member of this workspace with your access. You manage
              it; workspace owners can too.
            </DialogDescription>
          </DialogHeader>
          <form
            className="space-y-4"
            onSubmit={(e: FormEvent) => {
              e.preventDefault();
              if (nameValid) createMutation.mutate(trimmed);
            }}
          >
            <div className="space-y-2">
              <Label htmlFor="bot-name">Bot name</Label>
              <Input
                id="bot-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. helper"
                aria-describedby="bot-name-hint"
                autoComplete="off"
                autoFocus
              />
              <p id="bot-name-hint" className="text-xs text-muted-foreground">
                Lowercase letters, numbers and hyphens, 2 to 32 characters.
                People mention it as @name.
              </p>
            </div>
            <fieldset className="space-y-2">
              <legend className="text-sm font-medium">
                Who will mention this bot?
              </legend>
              <RadioGroup value="owner" aria-label="Who will mention this bot?">
                <div className="flex items-center gap-2">
                  <RadioGroupItem value="owner" id="bot-invokers-owner" />
                  <Label htmlFor="bot-invokers-owner" className="font-normal">
                    Just me
                  </Label>
                </div>
                <div className="flex items-start gap-2">
                  <RadioGroupItem
                    value="members"
                    id="bot-invokers-members"
                    disabled
                    aria-describedby="bot-invokers-members-hint"
                    className="mt-0.5"
                  />
                  <div className="space-y-1">
                    <Label
                      htmlFor="bot-invokers-members"
                      className="font-normal"
                    >
                      Any member
                    </Label>
                    <p
                      id="bot-invokers-members-hint"
                      className="text-xs text-muted-foreground"
                    >
                      Available with team bots
                    </p>
                  </div>
                </div>
              </RadioGroup>
            </fieldset>
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  setCreateOpen(false);
                  setName('');
                }}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={!nameValid || createMutation.isPending}
              >
                Create
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <ConnectBotDialog
        workspaceId={workspaceId}
        botId={connectingId}
        onClose={() => setConnectingId(null)}
      />

      {/* Disconnect a host */}
      <Dialog
        open={!!hostToDisconnect}
        onOpenChange={(open) => {
          if (!open) setHostToDisconnect(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              Disconnect {hostToDisconnect?.host.name ?? ''}
            </DialogTitle>
            <DialogDescription>
              Its key stops working right away, and it can no longer answer as{' '}
              {hostToDisconnect?.bot.username ?? 'the bot'}. The bot and its
              other hosts keep running. To use this machine again, connect it
              with a new code.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => setHostToDisconnect(null)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={disconnectMutation.isPending}
              onClick={() =>
                hostToDisconnect && disconnectMutation.mutate(hostToDisconnect)
              }
            >
              Disconnect
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Delete */}
      <Dialog
        open={!!botToDelete}
        onOpenChange={(open) => {
          if (!open) setBotToDelete(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete {botToDelete?.username ?? ''}</DialogTitle>
            <DialogDescription>
              The bot leaves the workspace and every connected host stops
              working right away. Its messages stay, under its name. This can't
              be undone.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => setBotToDelete(null)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={deleteMutation.isPending}
              onClick={() =>
                botToDelete && deleteMutation.mutate(botToDelete.id)
              }
            >
              Delete
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}
