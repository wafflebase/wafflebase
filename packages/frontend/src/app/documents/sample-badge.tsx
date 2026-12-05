import { Badge } from "@/components/ui/badge";

/**
 * The muted "Sample" pill after a seeded document's title in the documents
 * list (docs/design/onboarding.md § 2). Says the row is ours, not theirs, and
 * safe to remove.
 */
export function SampleBadge() {
  return (
    <Badge
      variant="outline"
      aria-label="Sample document"
      className="font-normal text-muted-foreground"
    >
      Sample
    </Badge>
  );
}
