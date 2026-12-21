import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { toast } from "sonner";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  GALLERY_SEARCH_CLEARABLE,
  TemplateGallery,
} from "@/app/templates/template-gallery";
import { createFromTemplate } from "@/api/templates";
import { isAuthExpiredError } from "@/api/auth";
import { userFacingError } from "@/api/http-error";
import { getDocumentPath } from "@/app/documents/document-list-utils";
import type { DocumentType } from "@/types/documents";
import { templatesMessages } from "./messages";
import { useTemplateTab } from "./use-template-tab";

/**
 * "New from template" — the picker behind the documents list's create menu
 * (docs/design/template-gallery.md, Phase 2).
 *
 * Unlike the workspace Templates tab, selecting here **creates immediately**:
 * the destination is unambiguous (the workspace and folder the user is looking
 * at), which is the whole reason to offer the picker from the create menu
 * rather than sending them to `/t/:id` to choose one.
 */
export function NewFromTemplateDialog({
  open,
  onOpenChange,
  workspaceId,
  folderId,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  workspaceId: string;
  /** The folder currently being viewed; omitted means the workspace root. */
  folderId?: string;
  onCreated?: () => void;
}) {
  const navigate = useNavigate();
  const [creating, setCreating] = useState(false);
  // Asked only while open; the workspace's own tab when it has templates,
  // else the public gallery (`useTemplateTab`).
  const initialTab = useTemplateTab(open ? workspaceId : undefined);

  const useTemplate = (card: { id: string }) => {
    if (creating) return;
    setCreating(true);
    createFromTemplate(card.id, workspaceId, folderId)
      .then((doc) => {
        onOpenChange(false);
        onCreated?.();
        toast.success(templatesMessages().newFrom.created);
        navigate(
          getDocumentPath({ id: doc.id, type: doc.type as DocumentType }),
        );
      })
      .catch((error) => {
        if (isAuthExpiredError(error)) return;
        toast.error(
          userFacingError(error, templatesMessages().newFrom.createFailed),
        );
      })
      .finally(() => setCreating(false));
  };

  const t = templatesMessages().newFrom;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="max-h-[85dvh] sm:max-w-3xl"
        onEscapeKeyDown={(e) => {
          // Esc in a non-empty gallery search clears it rather than closing.
          const target = e.target as HTMLElement | null;
          if (target?.dataset?.templateSearch === GALLERY_SEARCH_CLEARABLE) {
            e.preventDefault();
          }
        }}
      >
        <DialogHeader>
          <DialogTitle>{t.title}</DialogTitle>
          <DialogDescription>{t.description}</DialogDescription>
        </DialogHeader>
        {initialTab && (
          <Tabs defaultValue={initialTab}>
            <TabsList>
              <TabsTrigger value="workspace">{t.thisWorkspace}</TabsTrigger>
              <TabsTrigger value="public">{t.publicGallery}</TabsTrigger>
            </TabsList>
            {/* Both panes create into the *same* destination — the workspace and
              folder being viewed — so the tab changes where the template comes
              from and nothing about where the document lands. */}
            <TabsContent value="workspace" className="mt-4">
              <TemplateGallery
                scope="workspace"
                workspaceId={workspaceId}
                selectLabel={creating ? t.creating : t.use}
                emptyHint={t.workspaceEmpty}
                onSelect={useTemplate}
              />
            </TabsContent>
            <TabsContent value="public" className="mt-4">
              <TemplateGallery
                scope="public"
                selectLabel={creating ? t.creating : t.use}
                emptyHint={t.publicEmpty}
                onSelect={useTemplate}
              />
            </TabsContent>
          </Tabs>
        )}
      </DialogContent>
    </Dialog>
  );
}
