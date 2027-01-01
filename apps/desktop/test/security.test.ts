/**
 * T3.6 Validate — "renderer has no Node access (test); Electron security
 * checklist passes" (REQ-ADE-2, LLD §13.6).
 *
 * These read the sources rather than launching Electron. That is not a shortcut:
 * every property here is a *configuration* — a flag, a bridge's surface, a
 * bundler's externals — and the honest way to check a configuration is to read
 * it. A launched app that happened to have no Node in the renderer today would
 * prove nothing about the flag that let it.
 *
 * The one thing a source read cannot see is whether Electron honours the flags,
 * and that is Electron's contract rather than this project's.
 */
import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const APP_DIR = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (...parts: string[]): string => readFileSync(join(APP_DIR, ...parts), "utf8");

const main = read("src", "main", "index.ts");
const preload = read("src", "preload", "index.ts");
const forge = read("forge.config.ts");
const html = read("index.html");

describe("the renderer is a browser and nothing more (REQ-ADE-2)", () => {
  it("is created with context isolation, no node integration, and a sandbox", () => {
    expect(main).toContain("contextIsolation: true");
    expect(main).toContain("nodeIntegration: false");
    expect(main).toContain("sandbox: true");
    expect(main).toContain("webSecurity: true");
  });

  it("never turns any of those off, anywhere", () => {
    // The failure mode this catches is a second `BrowserWindow` — a preview, a
    // devtools helper — created with looser settings than the first.
    expect(main).not.toMatch(/nodeIntegration:\s*true/);
    expect(main).not.toMatch(/contextIsolation:\s*false/);
    expect(main).not.toMatch(/sandbox:\s*false/);
    expect(main).not.toMatch(/webSecurity:\s*false/);
    expect(main).not.toContain("enableRemoteModule");
    expect(main).not.toContain("allowRunningInsecureContent");
  });

  it("refuses navigation and window opening", () => {
    expect(main).toContain("will-navigate");
    expect(main).toContain("setWindowOpenHandler");
    expect(main).toContain('action: "deny"');
  });

  it("carries a Content-Security-Policy that keeps the renderer on loopback", () => {
    expect(html).toContain("Content-Security-Policy");
    expect(html).toContain("default-src 'self'");
    expect(html).toContain("script-src 'self'");
    // `connect-src` names loopback only: a renderer that could reach anywhere
    // else could exfiltrate a project. A port wildcard (`127.0.0.1:*`) is fine —
    // the service takes an ephemeral port — a host wildcard is not.
    // Read the policy itself, not the comment above it that explains the policy.
    const policy = /content="([^"]*default-src[^"]*)"/.exec(html)?.[1] ?? "";
    const connect = /connect-src([^;]*)/.exec(policy)?.[1] ?? "";
    expect(connect).toContain("127.0.0.1");
    for (const source of connect.trim().split(/\s+/)) {
      expect(source, `connect-src allows ${source}`).toMatch(
        /^(https?|wss?):\/\/(127\.0\.0\.1|localhost)(:\*|:\d+)?$/,
      );
    }
  });

  it("flips the packaged binary's fuses, so RunAsNode is off", () => {
    expect(forge).toContain("FuseV1Options.RunAsNode]: false");
    expect(forge).toContain("EnableNodeOptionsEnvironmentVariable]: false");
    expect(forge).toContain("EnableNodeCliInspectArguments]: false");
    expect(forge).toContain("OnlyLoadAppFromAsar]: true");
  });
});

describe("no renderer source reaches for Node (REQ-ADE-2)", () => {
  /*
   * Every renderer source there is, listed by reading the directory rather than
   * by hand (T10.3).
   *
   * Phase 3 wrote the list out; Phase 10 deleted eleven of the files on it and
   * added eleven others, and a hand-kept list is a list that goes quietly out of
   * date in exactly the direction that matters — a new screen nobody added to
   * it is a new screen nothing checks.
   */
  const rendererFiles = [
    ...readdirSync(join(APP_DIR, "src", "renderer"))
      .filter((name) => name.endsWith(".ts") || name.endsWith(".tsx"))
      .map((name) => ["src", "renderer", name]),
    ...readdirSync(join(APP_DIR, "src", "renderer", "shell"))
      .filter((name) => name.endsWith(".ts") || name.endsWith(".tsx"))
      .map((name) => ["src", "renderer", "shell", name]),
  ];

  it("found the renderer's sources", () => {
    expect(rendererFiles.length).toBeGreaterThan(10);
  });

  for (const parts of rendererFiles) {
    it(`${parts.slice(2).join("/")} imports no node: module, no electron, no fs`, () => {
      const source = read(...parts);
      expect(source).not.toMatch(/from\s+"node:/);
      expect(source).not.toMatch(/from\s+"electron"/);
      expect(source).not.toMatch(/\brequire\s*\(/);
      expect(source).not.toMatch(/\bprocess\.\w/);
      // And it does not reach the main process's modules by relative path,
      // which is the way a bundler would be talked into pulling `electron` in.
      expect(source).not.toMatch(/from\s+"\.\.\/main\//);
      expect(source).not.toMatch(/from\s+"\.\.\/preload\//);
    });
  }
});

describe("the preload bridge is four functions and two listeners (LLD §13.6)", () => {
  /*
   * §13.6 names four *callable* functions. The two `on…` entries are one-way
   * listeners with no handler on the other end: they can start nothing and read
   * nothing, and they exist because the main process sometimes has news the
   * renderer did not ask for — a service log line, and (T8.1) the project
   * `YAM_APP_PROJECT` opened before the renderer was there to open it.
   * Recorded as a deviation in `docs/spec/progress/phase-8.md`.
   */
  /*
   * And a fifth call, the stop with the service gone (PA-08; W5-1000): every
   * trigger writes the stop to disk itself, and the renderer has no other way
   * to. A stop only lowers access (design §5.3), so this call can widen
   * nothing: it takes an agent's name and which of the window's ways it was.
   */
  /*
   * And a sixth, freeing the stop keys from GNOME on the person's click
   * (W5-1061): it takes nothing from the window, and main answers only the
   * main window's own frame.
   */
  /*
   * And the setup panel's (D3): "Connect Claude Code", which takes nothing
   * from the window and runs only `claude mcp add-json` for Yam's own server;
   * where the broker runs; and the window's return to the front. And,
   * once a run, whether this Yam is the installed copy (YB-07), which takes
   * nothing from the window. And "Install the yam command" (N7, 0.2.5),
   * which takes nothing from the window and writes only ~/.local/bin/yam
   * and, once, the login file's PATH line.
   */
  it("exposes exactly the four calls, the stop, freeing the stop keys, the setup panel's three, the copy warning, and the seven listeners", () => {
    const exposed = [...preload.matchAll(/^\s{2}(\w+):/gm)].map((match) => match[1]);
    expect(exposed).toEqual([
      "openProject",
      "serviceInfo",
      "pickFile",
      "preferences",
      "stopWithoutService",
      "freeStopKeys",
      "connectClaudeCode",
      "installYamCommand",
      "setupStatus",
      "copyWarning",
      "onFront",
      "onTheme",
      "onServiceLog",
      "onStoppedOnDisk",
      "onResumedOnDisk",
      "onStopKeys",
      "onServiceOpened",
    ]);
  });

  it("has no generic invoke, so the bridge cannot grow behind its own back", () => {
    // A `invoke(channel, args)` would make this file a description of nothing:
    // the renderer could reach any handler the main process ever adds.
    expect(preload).not.toMatch(/invoke\s*[:(]\s*\(\s*channel/);
    const channels = [...preload.matchAll(/ipcRenderer\.invoke\("([^"]+)"/g)].map((m) => m[1]);
    expect(channels).toEqual([
      "app:openProject",
      "app:serviceInfo",
      "app:pickFile",
      "app:preferences",
      "access:stop",
      "access:free-stop-keys",
      "app:connectClaudeCode",
      "app:installYamCommand",
      "app:setupStatus",
      "app:copyWarning",
    ]);
  });

  it("hands the renderer data, not a live reference into the main process", () => {
    expect(preload).toContain("contextBridge.exposeInMainWorld");
  });
});

describe("accessibility, because the app is the desktop conformance target", () => {
  it("enables Chromium's accessibility support under YAM_A11Y (REQ-ADE-6)", () => {
    expect(main).toContain("setAccessibilitySupportEnabled(true)");
    expect(main).toContain('YAM_A11Y');
  });

  it("gives the packaged window no menu bar on Windows and Linux", () => {
    // Electron's default menu bar is drawn inside the window there, and its
    // buttons are views no application can give an automationId to.
    expect(main).toMatch(/if \(process\.platform !== "darwin" && app\.isPackaged\) window_\.removeMenu\(\);/);
  });
});

/**
 * BN-1 (2026-12-23). On macOS the Node inside Yam.app is signed so that only
 * Yam.app can start it, and every other program runs a second Node that Yam
 * unpacks into `~/Library/Application Support/Yam/runtime/`. That folder is the
 * person's, so another program can replace the file in it. It gains nothing by
 * doing so only while Yam.app never starts anything from there: a child of
 * Yam.app is answered for by macOS as Yam.
 */
describe("Yam.app runs its own Node, and starts nothing from the second Node's folder (BN-1)", () => {
  it("resolves its Node as the app, in one place", () => {
    const calls = main.match(/resolveNodeRuntime\([^)]*\)/g) ?? [];
    expect(calls).toEqual(['resolveNodeRuntime({ cli, caller: "app" })']);
  });

  it("starts a Node only by the path that resolution gave", () => {
    // Every spawn of the CLI in the main process names `runtime.path`; none names the second Node.
    const spawns = main.match(/\b(?:spawn|spawnSync|execFile|execFileSync)\(\s*[^,)]+/g) ?? [];
    expect(spawns.length).toBeGreaterThan(0);
    for (const one of spawns) expect(one).not.toMatch(/outside|secondNode/i);
    const service = read("src", "main", "service.ts");
    expect(service).not.toMatch(/outsideNode|ensureOutsideNode|outsideNodePath/);
  });
});

/**
 * BN-1: the app's own Node is signed so that macOS starts it only when the
 * process responsible for it is signed as Yam. The configuration is what
 * decides it, so the configuration is what is read: the one file it applies
 * to, the identifier it names, and that the test build never gets it.
 * `tools/repo-checks/test/installers.test.ts` loads the configuration and
 * signs a small app with it; `install-script.test.ts` holds the install
 * script to the same.
 */
describe("the app's own Node starts only for Yam.app (BN-1)", () => {
  const constraint = read("build", "launch-constraint.node.plist");

  it("is constrained by the responsible process's signing identifier, which is the app's bundle id", () => {
    expect([...constraint.matchAll(/<key>([^<]+)<\/key>\s*<string>([^<]+)<\/string>/g)].map((one) => [one[1], one[2]])).toEqual([["signing-identifier", "com.svatah.yam"]]);
    // The test build's id is one constant (BN-3, harness-environment.test.ts pins its value); Yam's own stays written here.
    expect(forge).toContain('appBundleId: testBuild ? TEST_BUNDLE_ID : "com.svatah.yam"');
  });

  it("applies to Resources/yam/node and no other path", () => {
    expect(forge).toContain("const APPS_OWN_NODE = /\\/Contents\\/Resources\\/yam\\/node$/;");
    // One place builds the argument, and the two signing paths are the only ones that use it.
    expect(forge.match(/"--launch-constraint-responsible"/g)).toHaveLength(3);
    expect(forge.match(/\.\.\.launchConstraint\(filePath\)/g)).toHaveLength(2);
    // And the capture helper, which takes pictures under Yam's Screen Recording (LV-16).
    expect(forge).toContain("const CAPTURE_HELPER_IN_APP = /\\/Contents\\/Helpers\\/yam-capture$/;");
  });

  it("is never on the test build, whose suites start its Node from test processes", () => {
    // With an identity: the test build has no signing options at all.
    expect(forge).toContain('const appleIdentity = testBuild ? undefined : setting("APPLE_SIGNING_IDENTITY");');
    // Ad hoc: only when asked, and never for the test build.
    expect(forge).toContain('return !testBuild && setting("YAM_ADHOC_NODE_CONSTRAINT") === "1";');
  });
});
