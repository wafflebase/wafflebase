import { Link } from "react-router-dom";

import { Button } from "@/components/ui/button";
import { SettingsSectionHeader } from "../settings-section";
import { auditMessages } from "./messages";
import { AUDIT_LOG_SECTION_ID, auditLogPath } from "./audit-paths";

/** The way into the audit log from workspace settings. Owners only. */
export function AuditLogSection({ workspaceRef }: { workspaceRef: string }) {
  const t = auditMessages();
  return (
    <section id={AUDIT_LOG_SECTION_ID} className="scroll-mt-16 space-y-3">
      <SettingsSectionHeader
        title={t.title}
        description={t.description}
        action={
          <Button size="sm" variant="outline" className="shrink-0" asChild>
            <Link to={auditLogPath(workspaceRef)}>{t.open}</Link>
          </Button>
        }
      />
    </section>
  );
}
