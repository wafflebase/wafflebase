// The iOS app icon set must have no alpha channel: App Store Connect rejects
// a 1024px marketing icon that has one, even when every pixel is opaque.
// `pnpm icon` flattens the set (`scripts/flatten-ios-icons.swift`); this
// catches a set regenerated without that step.

import { readFileSync, readdirSync } from "node:fs";
import { test } from "node:test";
import assert from "node:assert/strict";

const SET = new URL(
  "../src-tauri/gen/apple/Assets.xcassets/AppIcon.appiconset/",
  import.meta.url,
);

const PNG_SIGNATURE = "89504e470d0a1a0a";

/** Width, height and color type from a PNG's IHDR, which comes first. */
function header(bytes) {
  assert.equal(bytes.subarray(0, 8).toString("hex"), PNG_SIGNATURE);
  assert.equal(bytes.subarray(12, 16).toString("latin1"), "IHDR");
  return {
    width: bytes.readUInt32BE(16),
    height: bytes.readUInt32BE(20),
    colorType: bytes[25],
  };
}

/** Whether any chunk is `tRNS`, the alpha of a palette or gray image. */
function hasTransparencyChunk(bytes) {
  for (let at = 8; at + 8 <= bytes.length; ) {
    const length = bytes.readUInt32BE(at);
    const type = bytes.subarray(at + 4, at + 8).toString("latin1");
    if (type === "tRNS") return true;
    if (type === "IEND") return false;
    at += 12 + length;
  }
  return false;
}

const contents = JSON.parse(readFileSync(new URL("Contents.json", SET), "utf8"));

test("every icon the set lists exists, and the set has a 1024px icon", () => {
  const files = new Set(readdirSync(SET));
  const listed = contents.images.map((image) => image.filename);
  for (const name of listed) assert.ok(files.has(name), name);
  const marketing = contents.images.find((i) => i.idiom === "ios-marketing");
  assert.ok(marketing, "no ios-marketing icon");
  const { width, height } = header(readFileSync(new URL(marketing.filename, SET)));
  assert.deepEqual([width, height], [1024, 1024]);
});

test("no icon in the set has an alpha channel", () => {
  for (const name of readdirSync(SET).filter((f) => f.endsWith(".png"))) {
    const bytes = readFileSync(new URL(name, SET));
    const { colorType } = header(bytes);
    // 4 is gray + alpha and 6 is RGBA; 0, 2 and 3 carry alpha only in tRNS.
    assert.ok(![4, 6].includes(colorType), `${name}: color type ${colorType}`);
    assert.ok(!hasTransparencyChunk(bytes), `${name}: tRNS chunk`);
  }
});
