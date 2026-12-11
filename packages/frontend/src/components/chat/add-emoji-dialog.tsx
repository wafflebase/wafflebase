import { lazy, Suspense, useState } from "react";
import type { CustomEmojiDialogProps } from "./custom-emoji-dialog";

/*
 * The Add emoji dialog, loaded on first open: the picker and the message
 * line offer it, but few readers ever upload, so its code (and the image
 * preparation it pulls in) stays out of the chat chunk.
 */

const CustomEmojiDialog = lazy(() => import("./custom-emoji-dialog"));

export function AddEmojiDialog(props: CustomEmojiDialogProps) {
  // Once opened it stays mounted, so closing can animate out.
  const [asked, setAsked] = useState(props.open);
  if (props.open && !asked) setAsked(true);
  if (!asked) return null;
  return (
    <Suspense fallback={null}>
      <CustomEmojiDialog {...props} />
    </Suspense>
  );
}
