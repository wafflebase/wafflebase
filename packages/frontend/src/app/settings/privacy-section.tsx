import { ShowDocumentSetting } from "@/components/chat/show-document-setting";
import { RecordViewsSetting } from "@/components/record-views-setting";
import { BlockedUsersSection } from "./blocked-users-section";
import { settingsMessages } from "./messages";

/**
 * What others can learn about what you do: whether teammates see the
 * document you have open, whether your opens count in workspace analytics,
 * and who you blocked. The two switches used to sit in the account menu,
 * where a one-click toggle beside "Sign out" was easy to flip by accident
 * and hard to find again.
 */
export function PrivacySection() {
  const t = settingsMessages();
  return (
    <div className="space-y-6">
      <section className="space-y-2">
        <h2 className="text-lg font-semibold">{t.sections.privacy}</h2>
        {/* Each row hides itself against a backend without its setting. */}
        <div className="divide-y rounded-md border empty:hidden">
          <ShowDocumentSetting />
          <RecordViewsSetting />
        </div>
      </section>
      <BlockedUsersSection />
    </div>
  );
}
