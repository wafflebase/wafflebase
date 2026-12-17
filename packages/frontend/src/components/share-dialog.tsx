import { useState, useEffect, useRef } from "react";
import { toast } from "sonner";
import { IconShare, IconCopy, IconTrash } from "@tabler/icons-react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  DialogDescription,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";
import {
  createShareLink,
  getShareLinks,
  deleteShareLink,
  ShareLinkListItem,
  ShareLinkPermissions,
  shareLinkUrl,
} from "@/api/share-links";
import { isAuthExpiredError } from "@/api/auth";
import { userFacingError } from "@/api/http-error";
import { TemplateShareSection } from "@/components/template-share-section";
import { QrCodePopover } from "@/components/qr-code";

const DEFAULT_PERMISSIONS: ShareLinkPermissions = {
  canCreateEditorLink: false,
};

/**
 * A link row's Copy / QR / Revoke buttons: 28px for a cursor, inside a
 * row that is itself a compact control. `Button`'s coarse-pointer floor
 * still grows each to 44×44 on a phone (`min-h-11` / `min-w-11` outrank
 * the `size-7` box), so no fingertip variant is needed here.
 */
const LINK_ACTION_CLASS = "size-7";

const EXPIRATION_OPTIONS = [
  { value: "none", label: "No limit" },
  { value: "1h", label: "1 hour" },
  { value: "8h", label: "8 hours" },
  { value: "24h", label: "24 hours" },
  { value: "7d", label: "7 days" },
];

function formatExpiration(expiresAt: string | null): string {
  if (!expiresAt) return "No expiration";
  const expires = new Date(expiresAt);
  const now = new Date();
  if (expires < now) return "Expired";
  const diffMs = expires.getTime() - now.getTime();
  const diffHours = Math.floor(diffMs / (1000 * 60 * 60));
  const diffDays = Math.floor(diffHours / 24);
  if (diffDays > 0) return `Expires in ${diffDays}d`;
  if (diffHours > 0) return `Expires in ${diffHours}h`;
  const diffMinutes = Math.floor(diffMs / (1000 * 60));
  return `Expires in ${diffMinutes}m`;
}

/** Whether a share link still opens the document. */
function isLive(link: Pick<ShareLinkListItem, "expiresAt">): boolean {
  return !link.expiresAt || new Date(link.expiresAt).getTime() > Date.now();
}

/**
 * Redraw the document's share card if it is stale
 * (docs/design/share-link-previews.md § Share cards). Fire-and-forget: the
 * card is an enhancement, so failures are silent and nothing waits on it.
 * The drawing code is loaded only here, keeping it out of the editors.
 */
function refreshShareCard(documentId: string): void {
  import("@/lib/share-card-sync")
    .then(({ syncShareCard }) => syncShareCard(documentId))
    .catch(() => {});
}

/**
 * Renders the ShareDialog component.
 */
export function ShareDialog({ documentId }: { documentId: string }) {
  const [open, setOpen] = useState(false);
  const [role, setRole] = useState("viewer");
  const [expiration, setExpiration] = useState("none");
  const [links, setLinks] = useState<ShareLinkListItem[]>([]);
  const [permissions, setPermissions] =
    useState<ShareLinkPermissions>(DEFAULT_PERMISSIONS);
  const [loaded, setLoaded] = useState(false);
  const [loading, setLoading] = useState(false);
  // At most one share-card refresh per dialog open: on open when a live
  // link exists, else right after one is created. Members only:
  // `getShareLinks` answers only a workspace member, as the upload does.
  const cardRefreshed = useRef(false);
  const refreshCardOnce = () => {
    if (cardRefreshed.current) return;
    cardRefreshed.current = true;
    refreshShareCard(documentId);
  };

  // Refetch links + capabilities whenever the dialog opens or the document
  // changes, resetting first so stale permissions from a previous document
  // never leak into the gating below.
  useEffect(() => {
    if (!open) return;
    setLoaded(false);
    setLinks([]);
    setPermissions(DEFAULT_PERMISSIONS);
    cardRefreshed.current = false;
    let cancelled = false;
    getShareLinks(documentId)
      .then((res) => {
        if (cancelled) return;
        setLinks(res.links);
        setPermissions(res.permissions);
        if (res.links.some(isLive)) {
          cardRefreshed.current = true;
          refreshShareCard(documentId);
        }
      })
      .catch((error) => {
        if (cancelled || isAuthExpiredError(error)) return;
        // Surface the failure and still unblock the form: permissions stay at
        // their viewer-only default and the backend remains the real gate, so
        // the user can retry rather than facing a permanently disabled button.
        toast.error(
          userFacingError(
            error,
            "Couldn't load share links. Close and reopen Share to try again.",
          ),
        );
      })
      .finally(() => {
        if (!cancelled) setLoaded(true);
      });
    return () => {
      cancelled = true;
    };
  }, [open, documentId]);

  // A member who cannot create editor links must fall back to a viewer link.
  useEffect(() => {
    if (loaded && !permissions.canCreateEditorLink && role === "editor") {
      setRole("viewer");
    }
  }, [loaded, permissions.canCreateEditorLink, role]);

  /**
   * A denied clipboard permission is reported on its own, so a link that was
   * created is never announced as a failed creation.
   */
  const copyToClipboard = async (url: string, ok: string): Promise<void> => {
    try {
      await navigator.clipboard.writeText(url);
      toast.success(ok);
    } catch {
      toast.error("Couldn't copy the link. Use the copy button to try again.");
    }
  };

  const handleCreate = async () => {
    setLoading(true);
    let url: string;
    try {
      const link = await createShareLink(
        documentId,
        role,
        expiration === "none" ? null : expiration,
      );
      // The creator can always revoke a link they just made.
      setLinks((prev) => [{ ...link, canDelete: true }, ...prev]);
      url = shareLinkUrl(link.token);
      refreshCardOnce();
    } catch (error) {
      if (!isAuthExpiredError(error)) {
        toast.error(
          userFacingError(
            error,
            "Couldn't create the share link. Check your connection and try again.",
          ),
        );
      }
      return;
    } finally {
      setLoading(false);
    }
    await copyToClipboard(url, "Link created and copied to clipboard");
  };

  const handleCopy = async (token: string) => {
    await copyToClipboard(shareLinkUrl(token), "Link copied to clipboard");
  };

  const handleDelete = async (id: string) => {
    try {
      await deleteShareLink(id);
      setLinks((prev) => prev.filter((l) => l.id !== id));
      toast.success("Share link revoked");
    } catch (error) {
      if (isAuthExpiredError(error)) return;
      toast.error(
        userFacingError(
          error,
          "Couldn't revoke the share link. Check your connection and try again.",
        ),
      );
    }
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      {/* Labelled from md up in every editor (one trigger, so every
          document type matches): an icon-only share glyph is not what
          Google suite users look for. Below md the label is
          screen-reader-only and the 32px icon button stays, which keeps
          the mobile headers' fit.
          `aria-label` stays too: the template seed script clicks
          `[aria-label="Share"]`.
          It wears the header's one bordered treatment (a 1px rule,
          transparent, the zinc wash on hover) like More, Export and
          Slideshow beside it, not the outline button's fill and lift. */}
      <Tooltip>
        <TooltipTrigger asChild>
          <DialogTrigger asChild>
            <Button
              variant="outline"
              size="sm"
              className="h-8 min-w-8 cursor-pointer bg-transparent shadow-none hover:bg-muted dark:border-border dark:bg-transparent dark:hover:bg-muted pointer-coarse:min-w-11 has-[>svg]:px-2 md:has-[>svg]:px-2.5"
              aria-label="Share"
            >
              <IconShare className="h-4 w-4" aria-hidden="true" />
              <span className="sr-only md:not-sr-only">Share</span>
            </Button>
          </DialogTrigger>
        </TooltipTrigger>
        <TooltipContent>Share</TooltipContent>
      </Tooltip>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Share document</DialogTitle>
          <DialogDescription>
            Anyone with the link can open this document without signing in.
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-4 py-2">
          <div className="grid grid-cols-2 gap-2">
            <div className="grid gap-2">
              <Label htmlFor="share-role">Permission</Label>
              <Select value={role} onValueChange={setRole}>
                <SelectTrigger id="share-role" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="viewer">Viewer</SelectItem>
                  <SelectItem
                    value="editor"
                    disabled={!loaded || !permissions.canCreateEditorLink}
                  >
                    Editor
                  </SelectItem>
                </SelectContent>
              </Select>
              {loaded && !permissions.canCreateEditorLink && (
                <p className="text-muted-foreground text-xs">
                  Only the document owner or a workspace owner can create editor
                  links.
                </p>
              )}
            </div>
            <div className="grid gap-2">
              <Label htmlFor="share-expiration">Expiration</Label>
              <Select value={expiration} onValueChange={setExpiration}>
                <SelectTrigger id="share-expiration" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {EXPIRATION_OPTIONS.map((opt) => (
                    <SelectItem key={opt.value} value={opt.value}>
                      {opt.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
          {/* Directly under the fields it reads: below the Template section
              it sat a full screen away from them on a phone, and read as
              that section's action. */}
          <div className="flex justify-end">
            <Button onClick={handleCreate} disabled={loading || !loaded}>
              {loading ? "Creating..." : "Create link"}
            </Button>
          </div>
          {links.length > 0 && (
            <>
              <Separator />
              <div className="grid gap-2">
                <Label>Active links</Label>
                <div className="space-y-2 max-h-48 overflow-y-auto">
                  {links.map((link) => (
                    <div
                      key={link.id}
                      className="flex items-center justify-between rounded-md border px-3 py-2 text-sm"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="capitalize font-medium">
                          {link.role}
                        </span>
                        <span className="text-muted-foreground text-xs">
                          {formatExpiration(link.expiresAt)}
                        </span>
                      </div>
                      <div className="flex items-center gap-1">
                        <Button
                          variant="ghost"
                          size="icon"
                          className={LINK_ACTION_CLASS}
                          aria-label="Copy link"
                          onClick={() => handleCopy(link.token)}
                        >
                          <IconCopy className="h-3.5 w-3.5" />
                        </Button>
                        <QrCodePopover
                          url={shareLinkUrl(link.token)}
                          fileName={`share-link-${link.token.slice(0, 8)}`}
                          triggerClassName={LINK_ACTION_CLASS}
                        />
                        {link.canDelete && (
                          <Button
                            variant="ghost"
                            size="icon"
                            className={`${LINK_ACTION_CLASS} text-destructive`}
                            aria-label="Revoke link"
                            onClick={() => handleDelete(link.id)}
                          >
                            <IconTrash className="h-3.5 w-3.5" />
                          </Button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </>
          )}
          {/*
            `canCreateEditorLink` is the manager predicate the backend already
            resolved for this document — publishing a template takes the same
            tier, so it is reused rather than fetched a second time.
          */}
          <TemplateShareSection
            documentId={documentId}
            canManage={permissions.canCreateEditorLink}
            ready={loaded}
          />
        </div>
      </DialogContent>
    </Dialog>
  );
}
