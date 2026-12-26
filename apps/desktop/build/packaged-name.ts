import { join } from "node:path";

/** The test build's own product name, used for its bundle and for the folder its data is kept in (W2U-92). */
export const TEST_PRODUCT_NAME = "Yam Test";

/**
 * The test build's own bundle id on macOS, written into its Info.plist when it
 * is packaged (forge.config.ts, `YAM_APP_TEST_BUILD=1`). macOS holds a build
 * to its permissions by this id and its signature, so the test build has none
 * of the installed Yam's, and the app tells the two apart by it (BN-3,
 * `src/main/harness-environment.ts`).
 */
export const TEST_BUNDLE_ID = "com.svatah.yam.test";

/**
 * The name the packager gives a build's folder and executable
 * (`<name>-<platform>-<arch>/<name>`; on macOS the bundle, `<name>.app`).
 *
 * On Linux the test build's is `yam-test` (W5-51). Packaged as "Yam
 * Test-linux-arm64/Yam Test", it could not start on Ubuntu 24.04: Chromium
 * starts its sandbox helper by a path it splits at spaces ("failed to execvp:
 * …/out-test/Yam"). What the app calls itself is its product name, which
 * stays "Yam Test" there too: the window's title, Access, and the folder its
 * data is kept in. macOS and Windows keep "Yam Test", as their bundle, their
 * executable and their Squirrel package already say; the person's build is
 * "Yam" everywhere, which has no space to split at.
 */
export function packagerName(testBuild: boolean, platform: NodeJS.Platform): string {
  if (!testBuild) return "Yam";
  return platform === "darwin" || platform === "win32" ? TEST_PRODUCT_NAME : "yam-test";
}

/**
 * The class Electron gives Yam's windows on Linux (W5-1074): WM_CLASS on X11,
 * the app_id on Wayland. Electron 44's rule (electron.d.ts, `app.setDesktopName`):
 * the desktop name without ".desktop"; with neither `app.setDesktopName` nor
 * package.json's `desktopName`, as Yam has, "a lowercased, hyphenated slug of
 * the app's name". The app's name is the packed manifest's product name. g8
 * read it on GNOME: "Yam Test" gives "yam-test", "yam-test".
 */
export function linuxWindowClass(productName: string): string {
  return productName.trim().toLowerCase().replace(/\s+/g, "-");
}

/**
 * The Debian package's name: its command on PATH, its desktop entry's file
 * (`<name>.desktop`) and, being the class Electron gives the windows, the
 * entry's StartupWMClass (build/linux.desktop.ejs). GNOME 45 and later match a
 * window to the entry by that class, and drew a gear for a class no entry named.
 */
export function linuxPackageName(testBuild: boolean): string {
  return testBuild ? "yam-test" : "yam";
}

/** The package.json packed into the app: the test build's under its own product name, so Electron keeps its data apart from the person's Yam. */
export function packagedManifest<M extends { productName: string }>(manifest: M, testBuild: boolean): M {
  return testBuild ? { ...manifest, productName: TEST_PRODUCT_NAME } : manifest;
}

/**
 * The test build's broker, kept apart from the person's too (W3B-26): a state
 * and a registry of its own under the test build's data folder, for the service
 * the app starts and the broker it starts. W2U-92 moved Electron's folder and
 * left these where a broker keeps them when nothing moves it — the person's own
 * ~/Library/Application Support/yam. Its trust store too. A state or a store a
 * suite gives the app is kept, and the person's build is never moved: nothing
 * sets this in a shipped path.
 */
export function testBuildBroker(name: string, userData: string, env: Readonly<Record<string, string | undefined>>): Record<string, string> {
  if (name !== TEST_PRODUCT_NAME) return {};
  /*
   * And the projects it trusts: "Trust" on opening a project runs `yam
   * trust`, which kept the answer in the person's own trust store, so a
   * project trusted in Yam Test ran its code in the person's Yam, and on their
   * command line, with nothing asked (W3B-26's re-check). A store a suite
   * names is kept.
   */
  const trust: Record<string, string> = (env["YAM_TRUST_STORE"] ?? "").trim() !== "" ? {} : { YAM_TRUST_STORE: join(userData, "trusted-projects.json") };
  if ((env["YAM_BROKER_STATE_DIR"] ?? "").trim() !== "") return trust;
  const state = join(userData, "broker");
  return { YAM_BROKER_STATE_DIR: state, YAM_TEST_REGISTRY: "1", YAM_STOP_REGISTRY: join(state, "registry"), ...trust };
}
