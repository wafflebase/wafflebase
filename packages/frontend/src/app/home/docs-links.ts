import { docsUrl } from "./site-pages";

/**
 * Docs pages that more than one part of the marketing site links to. Plain
 * `<a href>` targets, never router `Link`s: the docs are a separate VitePress
 * site. A page only one section links to stays inline there as `docsUrl(...)`.
 * Functions, so each link is in the UI language when it renders.
 */
export const gettingStartedUrl = () => docsUrl("start/getting-started");
export const desktopGuideUrl = () => docsUrl("start/desktop");
export const iosGuideUrl = () => docsUrl("start/ios");
export const chatGuideUrl = () => docsUrl("collaborate/chat");
export const agentsUrl = () => docsUrl("agents/");
export const connectAgentUrl = () => docsUrl("agents/connect");
export const developersUrl = () => docsUrl("developers/");
export const mcpUrl = () => docsUrl("developers/mcp");
export const restApiUrl = () => docsUrl("developers/api/");
export const cliUrl = () => docsUrl("developers/cli/");
export const selfHostUrl = () => docsUrl("developers/self-hosting/");
export const selfHostDeployUrl = () => docsUrl("developers/self-hosting/deploy");
