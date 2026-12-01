import { IconServer } from '@tabler/icons-react';

import { DropdownMenuItem } from '@/components/ui/dropdown-menu';
import { unregisterCurrentPushDevice } from '@/lib/apns-token';
import { IOS_SERVER_PICKER_URL, isIosShell } from '@/lib/ios-shell';

/**
 * "Change server…" for the account menu, in the iOS app only. The desktop
 * app has the same command in its app menu; iOS has no menu bar, so without
 * this entry a server that loads leaves no way back to the picker.
 *
 * Leaving keeps the session on this server, so the device is unregistered
 * first, as sign-out does: otherwise this server would keep pushing this
 * user's notifications to the phone after it has moved to another one.
 */
export function ChangeServerMenuItem() {
  if (!isIosShell()) return null;
  return (
    <DropdownMenuItem
      onClick={async () => {
        await unregisterCurrentPushDevice();
        window.location.assign(IOS_SERVER_PICKER_URL);
      }}
      className="cursor-pointer"
    >
      <IconServer />
      Change server…
    </DropdownMenuItem>
  );
}
