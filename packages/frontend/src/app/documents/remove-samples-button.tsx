import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { removeSampleDocuments, restoreDocuments } from "@/api/documents";
import { userFacingError } from "@/api/http-error";
import type { Document } from "@/types/documents";

/**
 * "Remove samples" in the documents list toolbar (docs/design/onboarding.md
 * § 2): one click moves every sample document of the workspace to the Trash,
 * with the same Undo toast as any other move to the Trash. Shown only while
 * the list holds a sample the viewer may manage — in practice, to the
 * workspace owner of a new workspace.
 */
export function RemoveSamplesButton({
  workspaceId,
  documents,
}: {
  workspaceId: string;
  documents: Document[];
}) {
  const queryClient = useQueryClient();
  const samples = documents.filter((doc) => doc.sampleKey && doc.canManage);

  const invalidateLists = () => {
    queryClient.invalidateQueries({ queryKey: ["documents"] });
    queryClient.invalidateQueries({ queryKey: ["workspaces"] });
  };

  const restore = useMutation({
    mutationFn: (ids: string[]) => restoreDocuments(ids),
    onSuccess: (_res, ids) =>
      toast.success(
        ids.length === 1 ? "Sample restored" : `${ids.length} samples restored`,
      ),
    onError: (err) =>
      toast.error(
        userFacingError(err, "Couldn't restore. Open Trash to try again."),
      ),
    onSettled: () => invalidateLists(),
  });

  const remove = useMutation({
    mutationFn: async (ids: string[]) => {
      const { removed } = await removeSampleDocuments(workspaceId);
      return { removed, ids };
    },
    onSuccess: ({ removed, ids }) => {
      invalidateLists();
      if (removed === 0) return;
      toast.success(
        removed === 1
          ? "Moved 1 sample to Trash"
          : `Moved ${removed} samples to Trash`,
        {
          duration: 10_000,
          action: {
            label: "Undo",
            onClick: () => restore.mutate(ids),
          },
        },
      );
    },
    onError: (err) =>
      toast.error(
        userFacingError(err, "Couldn't remove the samples. Try again."),
      ),
  });

  if (samples.length === 0) return null;

  return (
    <Button
      variant="outline"
      disabled={remove.isPending}
      onClick={() => remove.mutate(samples.map((doc) => String(doc.id)))}
    >
      Remove samples
    </Button>
  );
}
