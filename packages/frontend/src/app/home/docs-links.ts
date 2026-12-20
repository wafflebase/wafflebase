import { docsUrl } from "./site-pages";

/**
 * Docs pages that more than one part of the marketing site links to. Plain
 * `<a href>` targets, never router `Link`s: the docs are a separate VitePress
 * site. A page only one section links to stays inline there as `docsUrl(...)`.
 */
export const GETTING_STARTED_URL = docsUrl("start/getting-started");
export const DESKTOP_GUIDE_URL = docsUrl("start/desktop");
export const IOS_GUIDE_URL = docsUrl("start/ios");
export const CHAT_GUIDE_URL = docsUrl("collaborate/chat");
export const AGENTS_URL = docsUrl("agents/");
export const CONNECT_AGENT_URL = docsUrl("agents/connect");
export const DEVELOPERS_URL = docsUrl("developers/");
export const MCP_URL = docsUrl("developers/mcp");
export const REST_API_URL = docsUrl("developers/api/");
export const CLI_URL = docsUrl("developers/cli/");
export const SELF_HOST_URL = docsUrl("developers/self-hosting/");
export const SELF_HOST_DEPLOY_URL = docsUrl("developers/self-hosting/deploy");
