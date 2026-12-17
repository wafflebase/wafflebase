import { Badge } from "@/components/ui/badge";
import { documentListMessages } from "./document-list.messages";

/**
 * The muted "Sample" pill after a seeded document's title in the documents
 * list (docs/design/onboarding.md § 2). Says the row is ours, not theirs, and
 * safe to remove.
 */
export function SampleBadge() {
  const t = documentListMessages();
  return (
    <Badge
      variant="outline"
      aria-label={t.sampleDocument}
      className="font-normal text-muted-foreground"
    >
      {t.sample}
    </Badge>
  );
}
