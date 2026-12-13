#!/usr/bin/env node
/**
 * Capture the App Store screenshots (docs/design/app-store-screenshots.md):
 * five screens of the "Juniper Labs" demo workspace for every device size
 * App Store Connect asks for, signed in as Maya Chen.
 *
 *   pnpm backend seed:appstore-demo
 *   pnpm frontend capture:appstore --out <dir> [--device iphone-6.9,ipad-13]
 *     [--shot 02-spreadsheet] [--base http://localhost:5173]
 *
 * Writes `<dir>/<device>/<shot>.png`. Needs the local stack (`pnpm dev`) and
 * the demo seeded just before, since the app renders the seeded times relative
 * to now. Each shot goes through `capture-before-after.mjs shoot`, which signs
 * in with a minted session cookie.
 */
import path from "node:path";
import { backendEnv, shoot, withPrisma } from "./capture-before-after.mjs";

/**
 * CSS viewport × device pixel ratio = the PNG size App Store Connect takes.
 * `collapseSidebar` is for widths where the sidebar stays open beside an
 * editor and squeezes it; the slides editor collapses it on its own.
 */
const DEVICES = [
  { name: "iphone-6.9", width: 440, height: 956, scale: 3 }, // 1320×2868
  { name: "iphone-6.3", width: 402, height: 874, scale: 3 }, // 1206×2622
  { name: "ipad-13", width: 1032, height: 1376, scale: 2 }, // 2064×2752
  { name: "iphone-duo-inner", width: 669, height: 951, scale: 3, collapseSidebar: true }, // 2007×2853
  { name: "iphone-duo-outer", width: 466, height: 678, scale: 3 }, // 1398×2034
];

/** What the seed creates (`packages/backend/scripts/appstore-demo/data.ts`). */
const DEMO = {
  email: "maya.chen@example.com",
  workspace: "juniper-labs",
  sheet: "Revenue by Region — H2",
  doc: "Mobile Editor Launch Brief",
  slides: "Q1 Product Roadmap",
  channel: "launch",
};

/**
 * Wait until the screen has content: no "Loading…" placeholder left (the
 * route's lazy chunk, the editor attaching to Yorkie), then a beat for the
 * canvas to paint. Stands in for `networkidle`, which a page holding a live
 * stream never reaches.
 */
async function settle(page) {
  await page.waitForFunction(() => !/Loading(…|\.\.\.)/.test(document.body.innerText), null, {
    timeout: 60_000,
  });
  await page.waitForTimeout(2500);
}

async function collapseSidebar(page) {
  const clicked = await page.evaluate(() => {
    const trigger = document.querySelector('[data-sidebar="trigger"]');
    trigger?.click();
    return Boolean(trigger);
  });
  if (!clicked) throw new Error("no sidebar trigger to collapse");
  await page.waitForTimeout(800);
}

/** No caret, focus ring or hover tooltip left in the shot. */
async function clearFocus(page) {
  await page.evaluate(() => document.activeElement?.blur());
  await page.mouse.move(5, 5);
  await page.keyboard.press("Escape");
  await page.waitForTimeout(1000);
}

/**
 * Zoom the doc to "Fit width" unless it already is (a phone opens there; a
 * wider screen opens at 100%), then scroll back to the top left: collapsing
 * the sidebar leaves the page scrolled sideways.
 */
async function fitWidth(page) {
  // The toolbar's zoom menu is labelled "Zoom, 100%" / "Zoom, Fit width (53%)".
  const zoom = page.locator('button[aria-label^="Zoom,"]').first();
  const label = (await zoom.getAttribute("aria-label").catch(() => null)) ?? "";
  if (label && !/Fit width/.test(label)) {
    await zoom.click();
    await page.waitForTimeout(300);
    await page.getByText(/Fit width/).first().click();
    await page.waitForTimeout(800);
  }
  await page.evaluate(() => {
    for (const el of document.querySelectorAll("*")) {
      if (el.scrollTop || el.scrollLeft) {
        el.scrollTop = 0;
        el.scrollLeft = 0;
      }
    }
  });
  await page.waitForTimeout(800);
}

/**
 * Open the thread at the "Today" divider: hide the channel intro ("This is
 * the very beginning of #launch", Add people, Edit topic) that sits above
 * it, scroll the thread to its top, and hide "Jump to latest".
 */
async function chatToToday(page) {
  const found = await page.evaluate(() => {
    const editTopic = [...document.querySelectorAll("button")].find((b) =>
      /Edit topic/.test(b.textContent),
    );
    if (!editTopic) return false;
    // The intro is the largest block around Edit topic that stops short of
    // the divider.
    let intro = editTopic;
    while (intro.parentElement && !/Today/.test(intro.parentElement.textContent)) {
      intro = intro.parentElement;
    }
    // No divider anywhere: the walk reached the root, and hiding that would
    // blank the page.
    if (!intro.parentElement) return false;
    intro.style.display = "none";
    for (let el = intro.parentElement; el; el = el.parentElement) el.scrollTop = 0;
    return true;
  });
  if (!found) throw new Error('no channel intro (Edit topic) above a "Today" divider');
  // "Jump to latest" shows up once the scroll has been seen; hide it after.
  await page.waitForTimeout(1000);
  await page.evaluate(() => {
    for (const b of document.querySelectorAll("button")) {
      if (/Jump to latest/.test(b.textContent)) b.style.visibility = "hidden";
    }
  });
  await page.mouse.move(5, 5);
  await page.waitForTimeout(1000);
}

/** The five screens, in App Store order. */
function shots(routes, device) {
  const collapse = device.collapseSidebar ? collapseSidebar : async () => {};
  return [
    { name: "01-documents", path: routes.documents, steps: settle },
    {
      name: "02-spreadsheet",
      path: routes.sheet,
      steps: async (page) => {
        await settle(page);
        await collapse(page);
      },
    },
    {
      name: "03-document",
      path: routes.doc,
      steps: async (page) => {
        await settle(page);
        await collapse(page);
        await fitWidth(page);
        await clearFocus(page);
      },
    },
    { name: "04-slides", path: routes.slides, steps: settle },
    {
      name: "05-chat",
      path: routes.chat,
      steps: async (page) => {
        await settle(page);
        await chatToToday(page);
      },
    },
  ];
}

async function resolveRoutes() {
  return withPrisma(async (prisma) => {
    const workspace = await prisma.workspace.findUnique({
      where: { slug: DEMO.workspace },
    });
    if (!workspace) {
      throw new Error(`no workspace ${DEMO.workspace}: run pnpm backend seed:appstore-demo`);
    }
    const doc = async (title) => {
      const found = await prisma.document.findFirst({
        where: { workspaceId: workspace.id, title, deletedAt: null },
      });
      if (!found) throw new Error(`no document "${title}": run the seed`);
      return found.id;
    };
    const channel = await prisma.chatChannel.findFirst({
      where: { workspaceId: workspace.id, name: DEMO.channel },
    });
    if (!channel) throw new Error(`no #${DEMO.channel}: run the seed`);
    return {
      documents: `/w/${DEMO.workspace}/documents`,
      sheet: `/s/${await doc(DEMO.sheet)}`,
      doc: `/d/${await doc(DEMO.doc)}`,
      slides: `/p/${await doc(DEMO.slides)}`,
      chat: `/w/${DEMO.workspace}/chat/${channel.id}`,
    };
  });
}

/**
 * Refuse anything but this machine, like the seed does
 * (`packages/backend/src/common/local-only.ts`): the script reads the
 * database and mints a session cookie for the app it opens.
 */
function assertLocal(name, url) {
  const host = new URL(url).hostname;
  if (!["localhost", "127.0.0.1", "[::1]"].includes(host)) {
    throw new Error(`${name} points at ${host}, not this machine; capture a local dev stack`);
  }
}

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i++) {
    const key = argv[i].replace(/^--/, "");
    const value = argv[i + 1];
    if (value === undefined || value.startsWith("--")) {
      throw new Error(`--${key} needs a value`);
    }
    args[key] = value;
    i++;
  }
  return args;
}

const list = (value) => (value ? value.split(",").map((v) => v.trim()) : undefined);

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!args.out) {
    throw new Error("usage: capture-appstore.mjs --out <dir> [--device a,b] [--shot a,b] [--base url]");
  }
  // `pnpm frontend capture:appstore` runs in packages/frontend; resolve the
  // output against where the command was typed.
  const out = path.resolve(process.env.INIT_CWD ?? process.cwd(), args.out);
  const wantDevices = list(args.device);
  const wantShots = list(args.shot);
  const devices = DEVICES.filter((d) => !wantDevices || wantDevices.includes(d.name));
  if (devices.length === 0) {
    throw new Error(`unknown --device; pick from ${DEVICES.map((d) => d.name).join(", ")}`);
  }

  assertLocal("--base", args.base ?? "http://localhost:5173");
  assertLocal("DATABASE_URL", backendEnv("DATABASE_URL"));
  const routes = await resolveRoutes();
  for (const device of devices) {
    for (const shot of shots(routes, device)) {
      if (wantShots && !wantShots.includes(shot.name)) continue;
      await shoot({
        path: shot.path,
        out: path.join(out, device.name, `${shot.name}.png`),
        user: DEMO.email,
        width: device.width,
        height: device.height,
        scale: device.scale,
        theme: "light",
        "block-spell-dict": true,
        "wait-until": "load",
        steps: shot.steps,
        ...(args.base ? { base: args.base } : {}),
      });
    }
  }
}

await main();
