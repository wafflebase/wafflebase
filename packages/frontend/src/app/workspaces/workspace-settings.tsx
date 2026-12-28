import { FormEvent, useEffect, useId, useState } from "react";
import { useLocation, useNavigate, useParams } from "react-router-dom";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Copy, Key, Plus, Trash2 } from "lucide-react";
import { copyText } from "@wafflebase/core/clipboard";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { Separator } from "@/components/ui/separator";
import { fetchMe, isAuthExpiredError } from "@/api/auth";
import { userFacingError } from "@/api/http-error";
import {
  fetchWorkspace,
  fetchWorkspaces,
  updateWorkspace,
  deleteWorkspace,
  fetchInvites,
  createInvite,
  revokeInvite,
  removeMember,
  fetchApiKeys,
  createApiKey,
  revokeApiKey,
  type WorkspaceDetail,
  type WorkspaceInvite,
  type ApiKey,
  type ApiKeyCreateResponse,
} from "@/api/workspaces";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import { LoadErrorState } from "@/components/load-error-state";
import {
  DATASOURCES_SECTION_ID,
  WorkspaceDataSourcesSection,
} from "./workspace-datasources-section";
import { WorkspaceWebhooksSection } from "./webhooks/webhooks-section";
import { AuditLogSection } from "./audit/audit-log-section";
import { AUDIT_LOG_SECTION_ID } from "./audit/audit-paths";
import { WEBHOOKS_SECTION_ID } from "./webhooks/webhook-paths";
import { RemoveMemberDialog } from "./webhooks/remove-member-dialog";
import { BotsSection } from "./bots/bots-section";
import { BOTS_SECTION_ID } from "./bots/bot-status";
import { EMOJI_SECTION_ID, EmojiSection } from "./emoji-section";
import { CLI_DEFAULT_SERVER, apiServer } from "./cli-server";
import { workspaceHomePath } from "@/app/workspaces/workspace-paths";
import { SettingSwitchRow } from "@/components/setting-switch-row";
import { SectionIndex, type IndexedSection } from "./section-index";
import { SettingsEmptyState, SettingsSectionHeader } from "./settings-section";
import { workspaceSettingsMessages } from "./settings.messages";
import { intlLocale } from "@/lib/i18n/format";

const GENERAL_SECTION_ID = "general";
const CHAT_SECTION_ID = "chat";
const MEMBERS_SECTION_ID = "members";
const API_KEYS_SECTION_ID = "api-keys";
const DANGER_SECTION_ID = "danger-zone" as const;

/** The index's entries, labelled in the UI language at render time. */
function indexedSections(
  ids: ReadonlyArray<keyof ReturnType<typeof workspaceSettingsMessages>["index"]>,
): IndexedSection[] {
  const labels = workspaceSettingsMessages().index;
  return ids.map((id) => ({ id, label: labels[id] }));
}

/**
 * The index pinned at the top of the page, in page order. Every section a
 * member sees, so the strip can always mark where they are; Invites rides
 * under Members, and the audit log and danger zone are listed only for an
 * owner, who is the only one shown them.
 */
const SECTION_INDEX = [
  GENERAL_SECTION_ID,
  CHAT_SECTION_ID,
  MEMBERS_SECTION_ID,
  API_KEYS_SECTION_ID,
  BOTS_SECTION_ID,
  EMOJI_SECTION_ID,
  DATASOURCES_SECTION_ID,
  WEBHOOKS_SECTION_ID,
] as const;

const OWNER_SECTIONS = [AUDIT_LOG_SECTION_ID, DANGER_SECTION_ID] as const;

/** Sections the page scrolls to when the URL's hash names one. */
const ANCHORED_SECTIONS: readonly string[] = [
  ...SECTION_INDEX,
  ...OWNER_SECTIONS,
];

/**
 * The shell lines that put a freshly minted key to work with the CLI and
 * the Claude Code plugin. The workspace goes in by id, not slug, so renaming
 * the workspace URL later does not break a script set up from here; the
 * server line appears only when this deployment is not the CLI's default.
 */
function cliSetupLines(key: string, workspaceId: string): string {
  const server = apiServer();
  const lines = [
    `export WAFFLEBASE_API_KEY=${key}`,
    `export WAFFLEBASE_WORKSPACE=${workspaceId}`,
  ];
  if (server !== CLI_DEFAULT_SERVER) {
    lines.push(`export WAFFLEBASE_SERVER=${server}`);
  }
  return lines.join("\n");
}

/**
 * Renders the workspace settings page with name editing, members, and invites.
 */
export default function WorkspaceSettings() {
  const { workspaceId } = useParams<{ workspaceId: string }>();
  const navigate = useNavigate();
  const { hash } = useLocation();
  const fieldId = useId();
  const queryClient = useQueryClient();
  const t = workspaceSettingsMessages();
  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const [deleteConfirmName, setDeleteConfirmName] = useState("");
  const [createKeyDialogOpen, setCreateKeyDialogOpen] = useState(false);
  const [keyName, setKeyName] = useState("");
  const [revealedKey, setRevealedKey] = useState<ApiKeyCreateResponse | null>(
    null,
  );
  const [keyToRevoke, setKeyToRevoke] = useState<ApiKey | null>(null);
  const [memberToRemove, setMemberToRemove] = useState<{
    userId: number;
    username: string;
  } | null>(null);

  const {
    data: workspace,
    isLoading,
    isError,
    error,
    refetch,
    isFetching,
  } = useQuery<WorkspaceDetail>({
    queryKey: ["workspaces", workspaceId],
    queryFn: () => fetchWorkspace(workspaceId!),
    enabled: !!workspaceId,
  });

  useEffect(() => {
    if (workspace) {
      setName(workspace.name);
      setSlug(workspace.slug);
    }
  }, [workspace]);

  // `/w/:id/datasources` redirects to `#datasources`, and webhook
  // notifications link to `#webhooks`. The browser's own anchor jump fires
  // before the page has data, so scroll once it renders.
  const loaded = !!workspace;
  useEffect(() => {
    const id = hash.slice(1);
    if (!loaded || !ANCHORED_SECTIONS.includes(id)) return;
    document.getElementById(id)?.scrollIntoView();
  }, [loaded, hash]);

  const { data: me } = useQuery({
    queryKey: ["me"],
    queryFn: fetchMe,
  });

  const isOwner =
    me &&
    workspace?.members.some((m) => m.user.id === me.id && m.role === "owner");
  const chatEnabled = !!workspace?.chatEnabled;

  const { data: invites = [] } = useQuery<WorkspaceInvite[]>({
    queryKey: ["workspaces", workspaceId, "invites"],
    queryFn: () => fetchInvites(workspaceId!),
    enabled: !!workspaceId && !!isOwner,
  });

  const updateMutation = useMutation({
    mutationFn: (data: { name?: string; slug?: string }) =>
      updateWorkspace(workspaceId!, data),
    onSuccess: (updated) => {
      queryClient.invalidateQueries({ queryKey: ["workspaces"] });
      if (updated.slug !== workspace?.slug) {
        navigate(`/w/${updated.slug}/settings`, { replace: true });
      }
      toast.success(t.toast.updated);
    },
    onError: () => toast.error(t.toast.updateFailed),
  });

  const chatMutation = useMutation({
    mutationFn: (chatEnabled: boolean) =>
      updateWorkspace(workspaceId!, { chatEnabled }),
    onSuccess: (updated) => {
      // Settle the switch on the answer now, not after the refetch below.
      queryClient.setQueryData<WorkspaceDetail>(
        ["workspaces", workspaceId],
        (prev) => prev && { ...prev, chatEnabled: updated.chatEnabled },
      );
      // The sidebar, editors and the workspace home all read the list.
      queryClient.invalidateQueries({ queryKey: ["workspaces"] });
      toast.success(
        updated.chatEnabled ? t.chat.enabledToast : t.chat.disabledToast,
      );
    },
    onError: () => toast.error(t.chat.failed),
  });

  const createInviteMutation = useMutation({
    mutationFn: () => createInvite(workspaceId!),
    onSuccess: () => {
      queryClient.invalidateQueries({
        queryKey: ["workspaces", workspaceId, "invites"],
      });
      toast.success(t.toast.inviteCreated);
    },
    onError: () => toast.error(t.toast.inviteCreateFailed),
  });

  const revokeInviteMutation = useMutation({
    mutationFn: (inviteId: string) => revokeInvite(workspaceId!, inviteId),
    onSuccess: () => {
      queryClient.invalidateQueries({
        queryKey: ["workspaces", workspaceId, "invites"],
      });
      toast.success(t.toast.inviteRevoked);
    },
    onError: () => toast.error(t.toast.inviteRevokeFailed),
  });

  const removeMemberMutation = useMutation({
    mutationFn: (userId: number) => removeMember(workspaceId!, userId),
    onSuccess: () => {
      queryClient.invalidateQueries({
        queryKey: ["workspaces", workspaceId],
      });
      // The removed member's webhooks were turned off with them.
      if (workspace) {
        queryClient.invalidateQueries({
          queryKey: ["workspaces", workspace.id, "webhooks"],
        });
      }
      setMemberToRemove(null);
      toast.success(t.toast.memberRemoved);
    },
    onError: () => toast.error(t.toast.memberRemoveFailed),
  });

  // Every member mints and manages their own keys, so this is not gated on
  // ownership. The server narrows the listing to the caller's own keys unless
  // they own the workspace, in which case it returns all of them.
  const { data: apiKeys = [] } = useQuery<ApiKey[]>({
    queryKey: ["workspaces", workspaceId, "api-keys"],
    queryFn: () => fetchApiKeys(workspaceId!),
    enabled: !!workspaceId,
  });

  /** Resolves a key's creator to a display name for the owner-only column. */
  const creatorName = (userId: number) =>
    workspace?.members.find((m) => m.user.id === userId)?.user.username ??
    t.unknownUser;

  const createApiKeyMutation = useMutation({
    mutationFn: (data: { name: string }) => createApiKey(workspaceId!, data),
    onSuccess: (result) => {
      queryClient.invalidateQueries({
        queryKey: ["workspaces", workspaceId, "api-keys"],
      });
      setCreateKeyDialogOpen(false);
      setKeyName("");
      setRevealedKey(result);
    },
    onError: () => toast.error(t.toast.keyCreateFailed),
  });

  const revokeApiKeyMutation = useMutation({
    mutationFn: (keyId: string) => revokeApiKey(workspaceId!, keyId),
    onSuccess: () => {
      queryClient.invalidateQueries({
        queryKey: ["workspaces", workspaceId, "api-keys"],
      });
      setKeyToRevoke(null);
      toast.success(t.toast.keyRevoked);
    },
    onError: () => toast.error(t.toast.keyRevokeFailed),
  });

  const deleteMutation = useMutation({
    mutationFn: () => deleteWorkspace(workspaceId!),
    onSuccess: async () => {
      const remaining = await queryClient.fetchQuery({
        queryKey: ["workspaces"],
        queryFn: fetchWorkspaces,
      });
      if (remaining.length > 0) {
        navigate(workspaceHomePath(remaining[0].slug), { replace: true });
      } else {
        navigate("/", { replace: true });
      }
      toast.success(t.toast.deleted);
    },
    onError: (err: Error) =>
      toast.error(
        userFacingError(err, t.toast.deleteFailed),
      ),
  });

  const formatDate = (iso: string) =>
    new Date(iso).toLocaleDateString(intlLocale());

  if (isLoading) {
    return (
      <div className="p-4 lg:p-6 max-w-4xl space-y-8">
        <div className="space-y-2">
          <Skeleton className="h-6 w-40" />
          <Skeleton className="h-9 w-64" />
        </div>
        <div className="space-y-2">
          <Skeleton className="h-6 w-40" />
          <Skeleton className="h-9 w-64" />
        </div>
        <div className="space-y-2">
          <Skeleton className="h-6 w-32" />
          <Skeleton className="h-40 w-full" />
        </div>
      </div>
    );
  }

  if (isError) {
    if (isAuthExpiredError(error)) {
      return null;
    }
    return (
      <LoadErrorState
        title={t.loadFailed}
        error={error}
        onRetry={() => void refetch()}
        isRetrying={isFetching}
        noAccessMessage={t.noAccess}
      />
    );
  }

  if (!workspace) return null;

  // Bots have their own section, which manages and deletes them.
  const people = workspace.members.filter((m) => m.user.kind !== "bot");
  const botCount = workspace.members.length - people.length;

  const copy = (text: string, done: string) => {
    void copyText(text).then(
      () => toast.success(done),
      () => toast.error(t.toast.copyFailed),
    );
  };

  const copyInviteLink = (token: string) =>
    copy(`${window.location.origin}/invite/${token}`, t.toast.inviteCopied);

  // What Save would send: only the fields that changed, and never a blank.
  const trimmedName = name.trim();
  const trimmedSlug = slug.trim();
  const changes: { name?: string; slug?: string } = {};
  if (trimmedName && trimmedName !== workspace.name) changes.name = trimmedName;
  if (trimmedSlug && trimmedSlug !== workspace.slug) changes.slug = trimmedSlug;
  const hasChanges = Object.keys(changes).length > 0;

  return (
    // The index spans the whole pane, as one bar like the header above it;
    // the sections take a measure wide enough for the four-column tables
    // (inputs and descriptions cap themselves narrower). The bottom padding
    // lets the last sections scroll up under the index, so following its
    // last links lands on them and marks them current.
    <div className="pb-[60dvh]">
      <SectionIndex
        sections={indexedSections(
          [
            ...SECTION_INDEX,
            ...(isOwner ? OWNER_SECTIONS : []),
          ].filter((id) => chatEnabled || id !== EMOJI_SECTION_ID) as Array<
            (typeof SECTION_INDEX)[number] | (typeof OWNER_SECTIONS)[number]
          >,
        )}
      />
      <div className="max-w-4xl space-y-8 p-4 lg:p-6">

        {/* One form for the name and the URL, with a Save that is always
            there (disabled until something changes): a Save that appeared on
            the first keystroke shrank the field beside it, and as a second
            filled button it competed with "Create invite link". Outline keeps
            that the page's one primary (DESIGN.md, the One Accent Rule). */}
        <section id={GENERAL_SECTION_ID} className="scroll-mt-16 space-y-3">
          <SettingsSectionHeader title={t.index.general} />
          <form
            className="space-y-4"
            onSubmit={(e: FormEvent) => {
              e.preventDefault();
              if (hasChanges) updateMutation.mutate(changes);
            }}
          >
            <div className="space-y-1.5">
              <label htmlFor={`${fieldId}-name`} className="text-sm font-medium">
                {t.general.name}
              </label>
              <Input
                id={`${fieldId}-name`}
                enterKeyHint="done"
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="sm:max-w-sm"
                aria-describedby={`${fieldId}-name-help`}
              />
              <p id={`${fieldId}-name-help`} className="text-sm text-muted-foreground">
                {t.general.nameHelp}
              </p>
            </div>
            <div className="space-y-1.5">
              <label htmlFor={`${fieldId}-slug`} className="text-sm font-medium">
                {t.general.url}
              </label>
              <div className="flex items-center gap-2 sm:max-w-sm">
                <span className="text-sm text-muted-foreground">/w/</span>
                <Input
                  id={`${fieldId}-slug`}
                  enterKeyHint="done"
                  value={slug}
                  onChange={(e) => setSlug(e.target.value)}
                  aria-describedby={`${fieldId}-slug-help`}
                />
              </div>
              <p id={`${fieldId}-slug-help`} className="text-sm text-muted-foreground">
                {t.general.urlHelp}
              </p>
            </div>
            <Button
              type="submit"
              variant="outline"
              disabled={!hasChanges || updateMutation.isPending}
            >
              {t.general.save}
            </Button>
          </form>
        </section>

        <Separator />

        {/* Chat is opt-in per workspace and off until an owner turns it on
            (docs/design/chat-first-workspace.md). It applies on the switch,
            like the account settings' switches, not through General's Save:
            it is one decision, not a field among a form's edits. */}
        <section id={CHAT_SECTION_ID} className="scroll-mt-16 space-y-3">
          <SettingsSectionHeader title={t.index.chat} />
          <div className="max-w-2xl divide-y rounded-md border">
            <SettingSwitchRow
              label={t.chat.label}
              hint={isOwner ? t.chat.hint : `${t.chat.hint} ${t.chat.ownerOnly}`}
              // While the change is in flight the switch shows where it is
              // going, so the click answers at once.
              checked={
                chatMutation.isPending
                  ? (chatMutation.variables ?? chatEnabled)
                  : chatEnabled
              }
              disabled={!isOwner || chatMutation.isPending}
              onCheckedChange={(next) => chatMutation.mutate(next)}
            />
          </div>
        </section>

        <Separator />

        {/* Members */}
        <section id={MEMBERS_SECTION_ID} className="scroll-mt-16 space-y-3">
          <SettingsSectionHeader
            title={t.index.members}
            description={
              <>
                {t.members.description}
                {botCount > 0 && (
                  <>
                    {" "}
                    {t.members.botsBefore(botCount)}{" "}
                    <a
                      href={`#${BOTS_SECTION_ID}`}
                      className="underline underline-offset-4"
                    >
                      {t.members.botsLink}
                    </a>
                    {t.members.botsAfter}
                  </>
                )}
              </>
            }
          />
          <div className="rounded-md border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t.members.username}</TableHead>
                  <TableHead className="max-sm:hidden">
                    {t.members.email}
                  </TableHead>
                  <TableHead>{t.members.role}</TableHead>
                  <TableHead className="text-right">
                    <span className="max-sm:sr-only">{t.actions}</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {people.map((member) => (
                  <TableRow key={member.id}>
                    {/* Below sm the email moves under the name as one
                        truncated line: four columns at phone width broke
                        addresses mid-word. `max-w-0 w-full` lets the cell
                        take the leftover width and no more, which is what
                        gives `truncate` an edge to cut at. */}
                    <TableCell className="max-sm:w-full max-sm:max-w-0">
                      <div className="truncate">{member.user.username}</div>
                      <div className="truncate text-xs text-muted-foreground sm:hidden">
                        {member.user.email}
                      </div>
                    </TableCell>
                    <TableCell className="text-muted-foreground max-sm:hidden">
                      {member.user.email}
                    </TableCell>
                    <TableCell>
                      <Badge variant="secondary">{t.role(member.role)}</Badge>
                    </TableCell>
                    <TableCell className="text-right">
                      {member.role !== "owner" &&
                        (isOwner || member.user.id === me?.id) && (
                          <Button
                            variant="ghost"
                            size="sm"
                            className="text-destructive hover:text-destructive"
                            aria-label={t.members.remove}
                            onClick={() =>
                              setMemberToRemove({
                                userId: member.user.id,
                                username: member.user.username,
                              })
                            }
                          >
                            <Trash2 className="h-4 w-4" />
                          </Button>
                        )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </section>

        {/* Invites — owner-only: listing invites is owner-gated too. */}
        {isOwner && (
          <>
            <Separator />

            <section className="space-y-3">
              <SettingsSectionHeader
                title={t.invites.title}
                description={t.invites.description}
                action={
                  <Button
                    size="sm"
                    onClick={() => createInviteMutation.mutate()}
                    disabled={createInviteMutation.isPending}
                    className="flex shrink-0 items-center gap-2"
                  >
                    <Plus className="w-4 h-4" />
                    {t.invites.create}
                  </Button>
                }
              />
              {invites.length > 0 ? (
                <div className="rounded-md border">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>{t.invites.role}</TableHead>
                        <TableHead>{t.invites.expires}</TableHead>
                        <TableHead className="text-right">{t.actions}</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {invites.map((invite) => (
                        <TableRow key={invite.id}>
                          <TableCell>
                            <Badge variant="secondary">{t.role(invite.role)}</Badge>
                          </TableCell>
                          <TableCell className="text-sm text-muted-foreground">
                            {invite.expiresAt
                              ? formatDate(invite.expiresAt)
                              : t.never}
                          </TableCell>
                          <TableCell className="text-right space-x-1">
                            <Button
                              variant="ghost"
                              size="sm"
                              aria-label={t.invites.copy}
                              onClick={() => copyInviteLink(invite.token)}
                            >
                              <Copy className="h-4 w-4" />
                            </Button>
                            <Button
                              variant="ghost"
                              size="sm"
                              className="text-destructive hover:text-destructive"
                              aria-label={t.invites.revoke}
                              onClick={() =>
                                revokeInviteMutation.mutate(invite.id)
                              }
                            >
                              <Trash2 className="h-4 w-4" />
                            </Button>
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              ) : (
                <SettingsEmptyState>{t.invites.empty}</SettingsEmptyState>
              )}
            </section>
          </>
        )}

        {/* API Keys */}
        <Separator />
        <section id={API_KEYS_SECTION_ID} className="scroll-mt-16 space-y-3">
          <SettingsSectionHeader
            title={t.index["api-keys"]}
            description={
              isOwner ? t.apiKeys.descriptionOwner : t.apiKeys.descriptionMember
            }
            action={
              // One primary per screen (DESIGN.md, the One Accent Rule): an
              // owner also sees "Create invite link", which is the page's
              // main action, so this one steps down to outline beside it.
              <Button
                size="sm"
                variant={isOwner ? "outline" : "default"}
                onClick={() => setCreateKeyDialogOpen(true)}
                className="flex shrink-0 items-center gap-2"
              >
                <Plus className="w-4 h-4" />
                {t.apiKeys.create}
              </Button>
            }
          />
          {apiKeys.length > 0 ? (
            <div className="rounded-md border">
              <Table>
                <TableHeader>
                  {/* Below sm only the name and the revoke button keep their
                      columns; the key prefix and last use ride under the
                      name, and who made it and when wait for a wider screen. */}
                  <TableRow>
                    <TableHead>{t.apiKeys.name}</TableHead>
                    <TableHead className="max-sm:hidden">
                      {t.apiKeys.key}
                    </TableHead>
                    {isOwner && (
                      <TableHead className="max-sm:hidden">
                        {t.apiKeys.createdBy}
                      </TableHead>
                    )}
                    <TableHead className="max-sm:hidden">
                      {t.apiKeys.created}
                    </TableHead>
                    <TableHead className="max-sm:hidden">
                      {t.apiKeys.lastUsed}
                    </TableHead>
                    <TableHead className="text-right">
                      <span className="max-sm:sr-only">{t.actions}</span>
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {apiKeys.map((apiKey) => (
                    <TableRow key={apiKey.id}>
                      <TableCell className="max-sm:w-full max-sm:max-w-0">
                        <div className="truncate">{apiKey.name}</div>
                        <div className="truncate text-xs text-muted-foreground sm:hidden">
                          <span className="font-mono">{apiKey.prefix}…</span>
                          {" · "}
                          {apiKey.lastUsedAt
                            ? t.apiKeys.lastUsedOn(formatDate(apiKey.lastUsedAt))
                            : t.apiKeys.neverUsed}
                        </div>
                      </TableCell>
                      <TableCell className="font-mono text-sm text-muted-foreground max-sm:hidden">
                        {apiKey.prefix}…
                      </TableCell>
                      {isOwner && (
                        <TableCell className="text-sm text-muted-foreground max-sm:hidden">
                          {creatorName(apiKey.createdBy)}
                        </TableCell>
                      )}
                      <TableCell className="text-sm text-muted-foreground max-sm:hidden">
                        {formatDate(apiKey.createdAt)}
                      </TableCell>
                      <TableCell className="text-sm text-muted-foreground max-sm:hidden">
                        {apiKey.lastUsedAt
                          ? formatDate(apiKey.lastUsedAt)
                          : t.never}
                      </TableCell>
                      <TableCell className="text-right">
                        <Button
                          variant="ghost"
                          size="sm"
                          className="text-destructive hover:text-destructive"
                          aria-label={t.apiKeys.revokeLabel(apiKey.name)}
                          onClick={() => setKeyToRevoke(apiKey)}
                        >
                          <Trash2 className="h-4 w-4" />
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          ) : (
            <SettingsEmptyState>{t.apiKeys.empty}</SettingsEmptyState>
          )}
        </section>

        <Separator />
        <BotsSection
          workspaceId={workspace.id}
          meId={me?.id}
          isOwner={!!isOwner}
          onMembersChanged={() =>
            void queryClient.invalidateQueries({
              queryKey: ["workspaces", workspaceId],
              exact: true,
            })
          }
        />

        {/* Custom emoji exist only for chat. */}
        {chatEnabled && (
          <>
            <Separator />
            <EmojiSection
              workspaceId={workspace.id}
              meId={me?.id}
              isOwner={!!isOwner}
            />
          </>
        )}

        <Separator />
        <WorkspaceDataSourcesSection workspaceId={workspaceId!} />

        <Separator />
        <WorkspaceWebhooksSection
          workspaceId={workspace.id}
          workspaceRef={workspaceId!}
        />

        {isOwner && (
          <>
            <Separator />
            <AuditLogSection workspaceRef={workspaceId!} />
          </>
        )}

        {/* Delete workspace. The heading stays neutral: the red-edged box
            and the destructive button already say what kind of place this is,
            and a red heading would make a third. */}
        {isOwner && <Separator />}
        {isOwner && (
            <section id={DANGER_SECTION_ID} className="scroll-mt-16 space-y-3">
              <SettingsSectionHeader title={t.index["danger-zone"]} />
              <div className="rounded-md border border-destructive/30 p-4">
                <div className="flex flex-col items-start gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <p className="text-sm font-medium">{t.danger.deleteThis}</p>
                    <p className="text-sm text-muted-foreground">
                      {t.danger.deleteThisHint}
                    </p>
                  </div>
                  <Button
                    variant="destructive"
                    className="h-auto min-h-9 max-w-full whitespace-normal"
                    onClick={() => setDeleteDialogOpen(true)}
                  >
                    {t.danger.deleteThis}
                  </Button>
                </div>
              </div>
            </section>
          )}
      </div>

      <Dialog
        open={!!keyToRevoke}
        onOpenChange={(open) => {
          if (!open) setKeyToRevoke(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {t.apiKeys.revokeTitle(keyToRevoke?.name ?? "")}
            </DialogTitle>
            <DialogDescription>{t.apiKeys.revokeDescription}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => setKeyToRevoke(null)}
            >
              {t.cancel}
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={revokeApiKeyMutation.isPending}
              onClick={() =>
                keyToRevoke && revokeApiKeyMutation.mutate(keyToRevoke.id)
              }
            >
              {t.apiKeys.revoke}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <RemoveMemberDialog
        workspaceId={workspace.id}
        member={memberToRemove}
        isSelf={memberToRemove?.userId === me?.id}
        pending={removeMemberMutation.isPending}
        onCancel={() => setMemberToRemove(null)}
        onConfirm={() => {
          if (memberToRemove) removeMemberMutation.mutate(memberToRemove.userId);
        }}
      />

      <Dialog
        open={deleteDialogOpen}
        onOpenChange={(open) => {
          setDeleteDialogOpen(open);
          if (!open) setDeleteConfirmName("");
        }}
      >
        <DialogContent phone="sheet">
          <DialogHeader>
            <DialogTitle>{t.danger.deleteTitle}</DialogTitle>
            <DialogDescription>
              {t.danger.deleteBefore} <strong>{workspace.name}</strong>
              {t.danger.deleteAfter}
            </DialogDescription>
          </DialogHeader>
          <form
            onSubmit={(e: FormEvent) => {
              e.preventDefault();
              if (deleteConfirmName !== workspace.name) return;
              deleteMutation.mutate();
            }}
          >
            <label
              htmlFor="delete-confirm"
              className="text-sm text-muted-foreground"
            >
              {t.danger.confirmBefore} <strong>{workspace.name}</strong>
              {t.danger.confirmAfter}
            </label>
            <Input
              id="delete-confirm"
              enterKeyHint="done"
              value={deleteConfirmName}
              onChange={(e) => setDeleteConfirmName(e.target.value)}
              className="mt-2"
              autoFocus
            />
            <DialogFooter className="mt-4">
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  setDeleteDialogOpen(false);
                  setDeleteConfirmName("");
                }}
              >
                {t.cancel}
              </Button>
              <Button
                type="submit"
                variant="destructive"
                disabled={
                  deleteConfirmName !== workspace.name ||
                  deleteMutation.isPending
                }
              >
                {t.danger.deleteButton}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Create API key dialog */}
      <Dialog
        open={createKeyDialogOpen}
        onOpenChange={(open) => {
          setCreateKeyDialogOpen(open);
          if (!open) setKeyName("");
        }}
      >
        <DialogContent phone="sheet">
          <DialogHeader>
            <DialogTitle>{t.apiKeys.create}</DialogTitle>
            <DialogDescription>{t.apiKeys.createDescription}</DialogDescription>
          </DialogHeader>
          <form
            onSubmit={(e: FormEvent) => {
              e.preventDefault();
              const trimmed = keyName.trim();
              if (trimmed) {
                createApiKeyMutation.mutate({ name: trimmed });
              }
            }}
          >
            <Input
              value={keyName}
              onChange={(e) => setKeyName(e.target.value)}
              placeholder={t.apiKeys.namePlaceholder}
              aria-label={t.apiKeys.nameLabel}
              enterKeyHint="done"
              autoFocus
            />
            <DialogFooter className="mt-4">
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  setCreateKeyDialogOpen(false);
                  setKeyName("");
                }}
              >
                {t.cancel}
              </Button>
              <Button
                type="submit"
                disabled={
                  !keyName.trim() || createApiKeyMutation.isPending
                }
              >
                {t.apiKeys.createButton}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Reveal API Key dialog */}
      <Dialog
        open={!!revealedKey}
        onOpenChange={(open) => {
          if (!open) setRevealedKey(null);
        }}
      >
        {/* Escape or a stray click outside would throw the key away for
            good, so only Done (or the close button) dismisses it. */}
        <DialogContent
          onEscapeKeyDown={(e) => e.preventDefault()}
          onInteractOutside={(e) => e.preventDefault()}
        >
          <DialogHeader>
            <DialogTitle>{t.apiKeys.createdTitle}</DialogTitle>
            <DialogDescription>{t.apiKeys.createdDescription}</DialogDescription>
          </DialogHeader>
          <p className="flex flex-wrap gap-x-3 text-xs text-muted-foreground">
            <span>{t.apiKeys.workspace(workspace.name)}</span>
            <span className="[overflow-wrap:anywhere]">
              {t.apiKeys.server(apiServer())}
            </span>
          </p>
          <div className="flex items-center gap-2 rounded-md border bg-muted p-3">
            <Key className="h-4 w-4 shrink-0 text-muted-foreground" />
            <code className="flex-1 text-sm break-all">
              {revealedKey?.key}
            </code>
            <Button
              variant="ghost"
              size="sm"
              aria-label={t.apiKeys.copy}
              onClick={() => {
                if (revealedKey) {
                  copy(revealedKey.key, t.toast.keyCopied);
                }
              }}
            >
              <Copy className="h-4 w-4" />
            </Button>
          </div>
          {revealedKey && (
            <div className="space-y-2">
              <p className="text-sm text-muted-foreground">
                {t.apiKeys.cliIntro}
              </p>
              <div className="flex items-start gap-2 rounded-md border bg-muted p-3">
                <pre
                  aria-label={t.apiKeys.cliLabel}
                  className="flex-1 whitespace-pre-wrap font-mono text-xs leading-relaxed [overflow-wrap:anywhere]"
                >
                  {cliSetupLines(revealedKey.key, workspace.id)}
                </pre>
                <Button
                  variant="ghost"
                  size="sm"
                  aria-label={t.apiKeys.cliCopy}
                  onClick={() => {
                    copy(
                      cliSetupLines(revealedKey.key, workspace.id),
                      t.toast.cliCopied,
                    );
                  }}
                >
                  <Copy className="h-4 w-4" />
                </Button>
              </div>
              <p className="text-sm text-muted-foreground">
                {t.apiKeys.cliOutro}
              </p>
            </div>
          )}
          <DialogFooter>
            <Button onClick={() => setRevealedKey(null)}>
              {t.apiKeys.done}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
