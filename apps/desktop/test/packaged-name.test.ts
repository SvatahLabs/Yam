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
import { TEST_PRODUCT_NAME, packagedManifest, packagerName, testBuildBroker } from "../build/packaged-name.js";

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
  // The macOS bundle, or the Linux and Windows folder (`yam-test-linux-arm64/resources`, W5-51).
  const app = existsSync(out)
    ? readdirSync(out)
        .flatMap((one) => [join(out, one, `${TEST_PRODUCT_NAME}.app`, "Contents", "Resources", "app.asar"), join(out, one, "resources", "app.asar")])
        .find((one) => existsSync(one))
    : undefined;
  it.runIf(app !== undefined)("a packaged test build names its data folder for itself, never the person's", () => {
    const packed = JSON.parse(fromAsar(app!, "package.json")) as { productName?: string; name: string };
    // Electron's app.getName(): the productName, else the name.
    const folder = packed.productName ?? packed.name;
    expect(folder.toLowerCase(), "the test build's data folder is the person's Yam folder").not.toBe(manifest.productName.toLowerCase());
    expect(folder).toBe(TEST_PRODUCT_NAME);
  });
});

/*
 * W5-51: on Ubuntu 24.04 the packaged test build could not start. Its folder
 * and executable were "Yam Test-linux-arm64/Yam Test", and Chromium starts its
 * sandbox helper by a path it splits at spaces: "failed to execvp:
 * …/out-test/Yam" (g1, R/g1/run1/smoke-2-setuid.txt). A copy at ~/yam-test,
 * with no space, started. So on Linux the packager names it `yam-test`; the
 * product name, which the window, Access and the data folder say, stays
 * "Yam Test", and macOS keeps "Yam Test.app".
 */
describe("the test build's folder and executable on Linux (W5-51)", () => {
  it("is yam-test there, with no space for Chromium to split the helper's path at, and Yam Test elsewhere", () => {
    expect(packagerName(true, "linux")).toBe("yam-test");
    expect(packagerName(true, "darwin")).toBe(TEST_PRODUCT_NAME);
    expect(packagerName(true, "win32")).toBe(TEST_PRODUCT_NAME);
    // The person's build has no space to split at, so it keeps its name everywhere.
    for (const platform of ["linux", "darwin", "win32"] as const) expect(packagerName(false, platform)).toBe("Yam");
    for (const platform of ["linux", "freebsd"] as const) expect(packagerName(true, platform)).not.toMatch(/\s/);
    // What the app calls itself is unchanged: the packed manifest still says Yam Test.
    expect(packagedManifest(manifest, true).productName).toBe(TEST_PRODUCT_NAME);
  });
});

/*
 * W3B-26 (the wave 3b verification's re-check of W2U-92): the data folder was
 * half of it. The service the app starts, and the broker that starts, found
 * their state by `YAM_BROKER_STATE_DIR`, which nothing set, so Yam Test opened
 * from the Dock or Finder kept its broker, its registry and its audit in the
 * person's own ~/Library/Application Support/yam, beside the person's Yam.
 */
describe("the test build's broker keeps its state apart from the person's Yam (W3B-26)", () => {
  const userData = join("/Users", "someone", "Library", "Application Support", TEST_PRODUCT_NAME);

  it("Yam Test: a broker state and a registry of its own, under its own folder", () => {
    const state = join(userData, "broker");
    expect(testBuildBroker(TEST_PRODUCT_NAME, userData, {})).toMatchObject({ YAM_BROKER_STATE_DIR: state, YAM_TEST_REGISTRY: "1", YAM_STOP_REGISTRY: join(state, "registry") });
    expect(testBuildBroker(TEST_PRODUCT_NAME, userData, { YAM_BROKER_STATE_DIR: " " })).toMatchObject({ YAM_BROKER_STATE_DIR: state, YAM_TEST_REGISTRY: "1", YAM_STOP_REGISTRY: join(state, "registry") });
  });

  it("a suite that gives Yam Test its own state keeps it, and the person's Yam is left as it is", () => {
    expect(testBuildBroker(TEST_PRODUCT_NAME, userData, { YAM_BROKER_STATE_DIR: "/tmp/a-suite", YAM_TRUST_STORE: "/tmp/a-suite/trusted.json" })).toEqual({});
    expect(testBuildBroker(manifest.productName, join("/Users", "someone", "Library", "Application Support", manifest.productName), {})).toEqual({});
  });

  /*
   * And the projects it trusts (the wave 3b verification's re-check of W3B-26,
   * check-broker). Opening a project asks whether its code may run, and "Trust"
   * runs `yam trust`, which kept the answer in the person's own
   * ~/Library/Application Support/yam/trusted-projects.json: a project trusted
   * in Yam Test then ran its code in the person's Yam, and on their command
   * line, with nothing asked.
   */
  it("Yam Test: the projects it trusts are kept under its own folder, not the person's", () => {
    expect(testBuildBroker(TEST_PRODUCT_NAME, userData, {})["YAM_TRUST_STORE"]).toBe(join(userData, "trusted-projects.json"));
    expect(testBuildBroker(TEST_PRODUCT_NAME, userData, { YAM_BROKER_STATE_DIR: "/tmp/a-suite" })).toEqual({ YAM_TRUST_STORE: join(userData, "trusted-projects.json") });
    expect(testBuildBroker(TEST_PRODUCT_NAME, userData, { YAM_TRUST_STORE: "/tmp/a-suite/trusted.json" })["YAM_TRUST_STORE"]).toBeUndefined();
    expect(testBuildBroker(manifest.productName, join("/Users", "someone", "Library", "Application Support", manifest.productName), {})).toEqual({});
  });

  it("the app sets it before anything starts: before the app is ready, and so before the service", () => {
    const main = readFileSync(join(here, "..", "src", "main", "index.ts"), "utf8");
    const set = main.indexOf("testBuildBroker(app.getName()");
    expect(set, "the main process never sets the test build's broker").toBeGreaterThan(-1);
    expect(set).toBeLessThan(main.indexOf("void app.whenReady()"));
  });
});
