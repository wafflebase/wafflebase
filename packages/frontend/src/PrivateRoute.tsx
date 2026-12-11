import { ReactElement, useCallback } from "react";
import { Navigate, Outlet, useLocation } from "react-router-dom";
import { Loader } from "./components/loader";
import { useQuery } from "@tanstack/react-query";
import { fetchMe, fetchYorkieToken, isBackendUnreachableError } from "./api/auth";
import { OfflineScreen } from "./components/offline-screen";
import { YorkieProvider } from "@yorkie-js/react";
import { ChatStreamHost } from "./components/chat/chat-stream-host";
import { MemberViewTracker } from "./components/member-view-tracker";
import { PushDeviceHost } from "./components/push-device-host";
import { ShareExtensionHost } from "./components/share-extension-host";
import { AccountSettingsProvider } from "./app/settings/account-settings-host";
import { loginPathFor } from "./app/login/login-path";

/**
 * Guards routes that require authenticated access.
 */
export const PrivateRoute = (): ReactElement => {
  const { data: me, isLoading, error, isFetching, refetch } = useQuery({
    queryKey: ["me"],
    queryFn: fetchMe,
    retry: false,
  });
  const retry = useCallback(() => void refetch(), [refetch]);
  const location = useLocation();

  if (isLoading) {
    return <Loader />;
  }

  // No response at all is not "signed out": say so, and keep the URL, so
  // the same route opens once the server answers again. Only while no user is
  // known: a refetch on window focus during an outage keeps the user React
  // Query already has, and the open document must stay mounted (the editor
  // reports its own connection state).
  if (!me && isBackendUnreachableError(error)) {
    return <OfflineScreen onRetry={retry} retrying={isFetching} />;
  }

  return me ? (
    <YorkieProvider
      rpcAddr={import.meta.env.VITE_YORKIE_RPC_ADDR}
      apiKey={import.meta.env.VITE_YORKIE_PUBLIC_KEY}
      metadata={{ userID: encodeURIComponent(me.username || "anonymous-user") }}
      authTokenInjector={fetchYorkieToken}
    >
      <ChatStreamHost />
      <MemberViewTracker />
      <PushDeviceHost />
      <ShareExtensionHost user={me} />
      <AccountSettingsProvider>
        <Outlet />
      </AccountSettingsProvider>
    </YorkieProvider>
  ) : (
    // `replace`, not a push: this is the app correcting the URL on its own
    // behalf, so it must not be refusable by `NavigationGuardProvider` (which
    // guards pushes only) and must not leave a back-button entry pointing at a
    // route that would immediately bounce the user here again. It carries
    // where they were going, so a deep link (an invite above all, whose
    // token is the whole visit) survives the sign-in round trip.
    <Navigate to={loginPathFor(location)} replace />
  );
};
