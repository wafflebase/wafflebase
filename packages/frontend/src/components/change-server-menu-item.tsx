import { IconServer } from '@tabler/icons-react';

import { revokeCurrentShareToken } from '@/api/share-tokens';
import { DropdownMenuItem } from '@/components/ui/dropdown-menu';
import { shellMessages } from '@/components/shell.messages';
import { unregisterCurrentPushDevice } from '@/lib/apns-token';
import { IOS_SERVER_PICKER_URL, isIosShell } from '@/lib/ios-shell';

/**
 * "Change server…" for the account menu, in the iOS app only. The desktop
 * app has the same command in its app menu; iOS has no menu bar, so without
 * this entry a server that loads leaves no way back to the picker.
 *
 * Leaving keeps the session on this server, so the device is unregistered
 * and its share-extension token revoked first, as sign-out does: otherwise
 * this server would keep pushing this user's notifications to the phone, and
 * the share extension would keep posting here, after it has moved to another
 * one. Both never throw and give up after 2 s, and run side by side.
 */
export function ChangeServerMenuItem() {
  if (!isIosShell()) return null;
  return (
    <DropdownMenuItem
      onClick={async () => {
        await Promise.all([
          unregisterCurrentPushDevice(),
          revokeCurrentShareToken(),
        ]);
        window.location.assign(IOS_SERVER_PICKER_URL);
      }}
      className="cursor-pointer"
    >
      <IconServer />
      {shellMessages().account.changeServer}
    </DropdownMenuItem>
  );
}
