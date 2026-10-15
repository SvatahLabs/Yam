/*
 * W2U-92: the test build's own data folder.
 *
 * Electron keeps an app's data in `<appData>/<app.getName()>`, and the name is
 * the `productName` of the package.json packed into the app, not the bundle's.
 * `node scripts/package-app.mjs --test` named the bundle "Yam Test" and left the
 * packed productName "Yam" — on macOS's case-insensitive disk, the person's own
 * `~/Library/Application Support/yam`. The suite's launches pass
 * `--user-data-dir` and never saw it; Yam Test opened again from the Dock or
 * Finder, in the owner's CA-X08 round of 2026-10-14, ran a broker and a service
 * there and wrote an audit into it.
 */
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { TEST_PRODUCT_NAME, packagedManifest } from "../build/packaged-name.js";

const here = dirname(fileURLToPath(import.meta.url));
const manifest = JSON.parse(readFileSync(join(here, "..", "package.json"), "utf8")) as { name: string; productName: string };

/** A file inside an asar archive: its header is a pickled JSON index of offsets after it. */
function fromAsar(archive: string, file: string): string {
  const buffer = readFileSync(archive);
  const headerSize = buffer.readUInt32LE(4);
  const index = JSON.parse(buffer.subarray(16, 16 + buffer.readUInt32LE(12)).toString("utf8")) as { files: Record<string, { offset: string; size: number }> };
  const entry = index.files[file]!;
  const start = 8 + headerSize + Number(entry.offset);
  return buffer.subarray(start, start + entry.size).toString("utf8");
}

describe("the test build keeps its data apart from the person's Yam (W2U-92)", () => {
  it("packs the test build's manifest under a name of its own, and the person's build's as it is", () => {
    expect(packagedManifest(manifest, true).productName).toBe(TEST_PRODUCT_NAME);
    expect(TEST_PRODUCT_NAME.toLowerCase()).not.toBe(manifest.productName.toLowerCase());
    expect(packagedManifest(manifest, false)).toEqual(manifest);
  });

  const out = join(here, "..", "out-test");
  const app = existsSync(out) ? readdirSync(out).map((one) => join(out, one, `${TEST_PRODUCT_NAME}.app`, "Contents", "Resources", "app.asar")).find((one) => existsSync(one)) : undefined;
  it.runIf(app !== undefined)("a packaged test build names its data folder for itself, never the person's", () => {
    const packed = JSON.parse(fromAsar(app!, "package.json")) as { productName?: string; name: string };
    // Electron's app.getName(): the productName, else the name.
    const folder = packed.productName ?? packed.name;
    expect(folder.toLowerCase(), "the test build's data folder is the person's Yam folder").not.toBe(manifest.productName.toLowerCase());
    expect(folder).toBe(TEST_PRODUCT_NAME);
  });
});
