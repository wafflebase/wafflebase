// Checks a running self-hosted install the way two people would use it, then
// takes it down and up again and checks that their work is still there.
//
//   ./install.sh --build && node smoke.mjs
//
// It reads the address and the first account from `.env`, and leaves one test
// account and a few documents behind. CI runs it (`verify-selfhost`).

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const env = Object.fromEntries(
  readFileSync(path.join(HERE, ".env"), "utf8")
    .split("\n")
    .filter((line) => /^[A-Z_]+=/.test(line))
    .map((line) => [line.slice(0, line.indexOf("=")), line.slice(line.indexOf("=") + 1)]),
);
const ORIGIN = env.PUBLIC_URL;
const API = `${ORIGIN}/backend`;
const YORKIE = `${ORIGIN}/yorkie.v1.YorkieService`;
const run = Date.now().toString(36);

const compose = (...args) =>
  execFileSync("docker", ["compose", ...args], { cwd: HERE, encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] });

async function check(name, body) {
  const started = Date.now();
  const result = await body();
  console.log(`ok - ${name} (${Date.now() - started} ms)`);
  return result;
}

/** A person: fetch with a cookie jar. */
class Person {
  cookies = new Map();

  async fetch(url, init = {}) {
    const res = await fetch(url, {
      redirect: "manual",
      ...init,
      headers: {
        origin: ORIGIN,
        cookie: [...this.cookies].map(([k, v]) => `${k}=${v}`).join("; "),
        ...init.headers,
      },
    });
    for (const cookie of res.headers.getSetCookie()) {
      const [, name, value] = /^([^=]+)=([^;]*)/.exec(cookie);
      this.cookies.set(name, value);
    }
    return res;
  }

  async json(method, pathname, body) {
    const res = await this.fetch(`${API}${pathname}`, {
      method,
      ...(body && { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
    });
    const text = await res.text();
    assert.ok(res.ok, `${method} ${pathname}: ${res.status} ${text}`);
    return text ? JSON.parse(text) : undefined;
  }

  /** The sign-in forms: a native post, answered with a redirect. */
  async form(pathname, fields) {
    const res = await this.fetch(`${API}${pathname}`, { method: "POST", body: new URLSearchParams(fields) });
    assert.equal(res.status, 303, `${pathname}: ${res.status}`);
    const location = res.headers.get("location");
    assert.doesNotMatch(location, /error=/);
    return location;
  }
}

const yorkie = (method, body, token) =>
  fetch(`${YORKIE}/${method}`, {
    method: "POST",
    headers: { "content-type": "application/json", ...(token && { authorization: token }) },
    body: JSON.stringify(body),
  });

async function attach(documentKey, token) {
  const activated = await yorkie("ActivateClient", { clientKey: `smoke-${randomBytes(6).toString("hex")}` }, token);
  assert.equal(activated.status, 200, `ActivateClient: ${await activated.clone().text()}`);
  const { clientId } = await activated.json();
  return yorkie(
    "AttachDocument",
    { clientId, changePack: { documentKey, checkpoint: { serverSeq: "0", clientSeq: 0 }, versionVector: {} } },
    token,
  );
}

await check("the app, its configuration and the docs are served", async () => {
  const get = (p) => fetch(`${ORIGIN}${p}`, { redirect: "manual" });
  const index = await get("/");
  const html = await index.text();
  assert.equal(index.headers.get("cache-control"), "no-cache");
  assert.match(html, /<script src="\/config\.js">/);
  assert.equal(await (await get("/w/some/documents")).text(), html, "an app route serves index.html");
  // Both are API routes too; at the root they belong to the app.
  assert.equal(await (await get("/s/some-sheet")).text(), html, "a spreadsheet's address is the app's");
  assert.equal(await (await get("/oauth/consent?request=x")).text(), html, "the consent page is the app's");

  const config = await get("/config.js");
  assert.equal(config.headers.get("cache-control"), "no-cache");
  assert.match(await config.text(), /__WAFFLEBASE_CONFIG__/);
  assert.equal((await get("/sw.js")).headers.get("cache-control"), "no-cache");

  const asset = await get(/\/assets\/[^"]+\.js/.exec(html)[0]);
  assert.equal(asset.status, 200);
  assert.match(asset.headers.get("cache-control"), /immutable/);
  assert.ok(asset.headers.get("content-encoding"), "assets are compressed");
  for (const missing of ["/assets/gone-abc123.js", "/docs/assets/gone.js", "/docs/no-such-page"]) {
    const res = await get(missing);
    assert.equal(res.status, 404, missing);
    assert.doesNotMatch(res.headers.get("cache-control") ?? "", /immutable/);
  }
  assert.equal((await get("/docs")).status, 301);
  assert.match(await (await get("/docs/developers/self-hosting/")).text(), /Self-hosting/);
});

await check("an MCP client can discover how to sign in", async () => {
  const mcp = await fetch(`${API}/mcp`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
  assert.equal(mcp.status, 401);
  // The addresses a client derives, in the order it follows them (RFC 9728,
  // then RFC 8414: the issuer's path goes after the well-known name).
  const [, resourceUrl] = /resource_metadata="([^"]+)"/.exec(mcp.headers.get("www-authenticate"));
  assert.equal(resourceUrl, `${ORIGIN}/.well-known/oauth-protected-resource/backend/mcp`);
  const resource = await (await fetch(resourceUrl)).json();
  assert.equal(resource.resource, `${API}/mcp`);
  assert.deepEqual(resource.authorization_servers, [API]);
  const metadata = await (await fetch(`${ORIGIN}/.well-known/oauth-authorization-server/backend`)).json();
  assert.equal(metadata.issuer, API);
});

await check("Yorkie's AdminService is not reachable", async () => {
  // Raw requests: `fetch` would resolve the dots before sending them.
  for (const target of [
    "/yorkie.v1.AdminService/LogIn",
    "/yorkie.v1.YorkieService/../yorkie.v1.AdminService/LogIn",
    "/yorkie.v1.YorkieService/%2e%2e/yorkie.v1.AdminService/LogIn",
    "//yorkie.v1.AdminService/LogIn",
    "/backend/../yorkie.v1.AdminService/LogIn",
    "/yorkie.v1.ClusterService/DetachDocument",
  ]) {
    const { request } = await import(ORIGIN.startsWith("https") ? "node:https" : "node:http");
    const { status, body } = await new Promise((resolve, reject) => {
      const { hostname, port } = new URL(ORIGIN);
      const req = request(
        { hostname, port, path: target, method: "POST", headers: { "content-type": "application/json" } },
        (res) => {
          let text = "";
          res.on("data", (chunk) => (text += chunk)).on("end", () => resolve({ status: res.statusCode, body: text }));
        },
      );
      req.on("error", reject);
      req.end(JSON.stringify({ username: "admin", password: "wrong" }));
    });
    assert.ok(status >= 400, `${target}: ${status}`);
    // Connect answers with a JSON error code; reaching Yorkie would show one.
    assert.doesNotMatch(body, /"code"/, target);
  }
});

const owner = new Person();
await check("the first account signs in and is an administrator", async () => {
  const location = await owner.form("/auth/local/login", {
    email: env.LOCAL_ADMIN_EMAIL,
    password: env.LOCAL_ADMIN_PASSWORD,
  });
  assert.ok(location.startsWith(ORIGIN), location);
  const me = await owner.json("GET", "/auth/me");
  assert.equal(me.email, env.LOCAL_ADMIN_EMAIL);
  assert.equal(me.id, 1, "WAFFLEBASE_ADMIN_IDS names the first account");
});
const [workspace] = await owner.json("GET", "/workspaces");
await check("the first account has the welcome sample", async () => {
  for (let i = 0; ; i++) {
    const rows = compose("exec", "-T", "postgres", "psql", "-U", "wafflebase", "-Atc",
      `select count(*) from "Document" where "sampleKey" is not null and "workspaceId" = '${workspace.id}'`);
    if (rows.trim() === "1") return;
    assert.ok(i < 30, "no welcome sample within a minute");
    await new Promise((resolve) => setTimeout(resolve, 2000));
  }
});

const guest = new Person();
await check("a teammate signs up from an invite link and joins", async () => {
  const { token } = await owner.json("POST", `/workspaces/${workspace.id}/invites`, { role: "member" });
  await guest.form("/auth/local/signup", {
    inviteToken: token,
    name: "Smoke Test",
    email: `smoke-${run}@example.com`,
    password: randomBytes(12).toString("hex"),
  });
  await guest.json("POST", `/invites/${token}/accept`);
  const joined = await guest.json("GET", "/workspaces");
  assert.ok(joined.some((w) => w.id === workspace.id));
});

const sheet = await owner.json("POST", `/workspaces/${workspace.id}/documents`, { title: `Smoke ${run}`, type: "sheet" });
const tabs = `/api/v1/workspaces/${workspace.id}/documents/${sheet.id}/tabs`;
let tab;
await check("two people edit one document", async () => {
  await owner.json("PATCH", `${tabs}/tab-1/cells`, { cells: { A1: { value: "from the owner" } } });
  [tab] = await owner.json("GET", tabs);
  await guest.json("PATCH", `${tabs}/${tab.id}/cells`, { cells: { B1: { value: "from the teammate" } } });
});

await check("Yorkie refuses a document to anyone without access", async () => {
  const key = `sheet-${sheet.id}`;
  const anonymous = await attach(key);
  assert.ok([401, 403].includes(anonymous.status), `anonymous attach: ${anonymous.status} ${await anonymous.text()}`);
  const { token } = await owner.json("GET", "/auth/yorkie-token");
  const member = await attach(key, token);
  assert.equal(member.status, 200, `member attach: ${await member.clone().text()}`);
  assert.match(compose("logs", "backend"), /yorkie auth webhook: enforcing per-document access/);
});

const png = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);
const upload = async (pathname, bytes, type, name) => {
  const body = new FormData();
  body.append("file", new Blob([bytes], { type }), name);
  const res = await owner.fetch(`${API}${pathname}`, { method: "POST", body });
  assert.ok(res.ok, `${pathname}: ${res.status} ${await res.clone().text()}`);
  return res.json();
};
const big = randomBytes(90 * 1024 * 1024);
let image;
let file;
await check("an image and a 90 MB file upload", async () => {
  image = await upload(`/api/v1/workspaces/${workspace.id}/images`, png, "image/png", "dot.png");
  const stored = await upload("/files", big, "application/octet-stream", "big.bin");
  file = await owner.json("POST", `/workspaces/${workspace.id}/documents`, {
    title: `big-${run}.bin`,
    type: "file",
    fileId: stored.id,
  });
});

async function everythingIsThere() {
  const cells = await guest.json("GET", `${tabs}/${tab.id}/cells`);
  const text = JSON.stringify(cells);
  assert.match(text, /from the owner/);
  assert.match(text, /from the teammate/);
  const picture = await owner.fetch(`${API}${image.url}`);
  assert.equal(picture.status, 200, image.url);
  assert.deepEqual(Buffer.from(await picture.arrayBuffer()), png);
  const res = await owner.fetch(`${API}/documents/${file.id}/file`);
  assert.ok(Buffer.from(await res.arrayBuffer()).equals(big), "the file comes back unchanged");
}
await check("everything reads back", everythingIsThere);

await check("the event stream arrives at once", async () => {
  const stop = new AbortController();
  const res = await owner.fetch(`${API}/notifications/stream`, { signal: stop.signal });
  assert.match(res.headers.get("content-type"), /text\/event-stream/);
  const timer = setTimeout(() => stop.abort(new Error("no event within 5 s")), 5000);
  const { value } = await res.body.getReader().read();
  clearTimeout(timer);
  assert.ok(value.length > 0);
  stop.abort();
});

await check("it comes back after docker compose down and up", async () => {
  compose("down");
  compose("up", "-d");
  for (let i = 0; compose("ps", "--format", "{{.Health}}", "web").trim() !== "healthy"; i++) {
    assert.ok(i < 60, "not ready within two minutes");
    await new Promise((resolve) => setTimeout(resolve, 2000));
  }
});
await check("everything is still there, sessions included", everythingIsThere);

await check("an invented X-Forwarded-For does not escape the rate limit", async () => {
  const answers = [];
  for (let i = 0; i < 12; i++) {
    const res = await fetch(`${API}/auth/local/login`, {
      method: "POST",
      redirect: "manual",
      headers: { origin: ORIGIN, "x-forwarded-for": `203.0.113.${i}` },
      body: new URLSearchParams({ email: "nobody@example.com", password: "not-the-password" }),
    });
    answers.push(new URL(res.headers.get("location")).searchParams.get("error"));
  }
  assert.ok(answers.includes("local_too_many_attempts"), `never limited: ${answers}`);
});

console.log(`\nAll checks passed on ${ORIGIN}`);
process.exit(0);
