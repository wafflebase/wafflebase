import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { formPublishMessages } from "./publish.messages";

/**
 * Asks before publishing a form whose outline carries branching warnings:
 * some respondents would skip a section or submit early. Review goes to the
 * warning; Publish anyway goes ahead. Owned by the builder, like Discard
 * changes, since Publish can start from the phone's More menu.
 */
export function BranchWarningsDialog({
  open,
  count,
  onOpenChange,
  onReview,
  onPublish,
}: {
  open: boolean;
  count: number;
  onOpenChange: (open: boolean) => void;
  onReview: () => void;
  onPublish: () => void;
}) {
  const t = formPublishMessages();
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent className="sm:max-w-sm">
        <AlertDialogHeader>
          <AlertDialogTitle>{t.branchWarningsTitle(count)}</AlertDialogTitle>
          <AlertDialogDescription>{t.branchWarningsBody}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel onClick={onReview}>{t.branchWarningsReview}</AlertDialogCancel>
          <AlertDialogAction onClick={onPublish}>{t.branchWarningsPublish}</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
