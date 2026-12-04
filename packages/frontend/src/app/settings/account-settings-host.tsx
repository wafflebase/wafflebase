import { Suspense } from "react";
import { lazyWithRetry } from "@/lib/lazy-with-retry";
import { useAccountSettings } from "./use-account-settings";

// Its own chunk: every signed-in route mounts the host, and only a visit to
// the settings should pay for the panel and its sections.
const AccountSettingsDialog = lazyWithRetry(
  () => import("./account-settings-dialog"),
);

/**
 * Opens the account settings over any signed-in page while the URL carries
 * `?settings=<section>`. Mounted once, in `PrivateRoute`, beside the other
 * app-wide hosts, so the editors (which sit outside `Layout`) get it too
 * and public routes never do.
 */
export function AccountSettingsHost() {
  const { section, show, close } = useAccountSettings();
  if (!section) return null;
  return (
    <Suspense fallback={null}>
      <AccountSettingsDialog
        section={section}
        onSectionChange={show}
        onClose={close}
      />
    </Suspense>
  );
}
