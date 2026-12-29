/**
 * The app installers: signed when the environment asks, unsigned when it does
 * not, and never signed for the test build (docs/project/signing.md).
 *
 * Signing cannot be run here. It needs an Apple Developer ID certificate, a
 * notarization account and a Windows code-signing certificate, and nothing in
 * this repository holds any of them. What can be checked is the decision that
 * leads up to it, which is where the failures that matter live:
 *
 * * a build with no credentials must be exactly the unsigned build it was, or
 *   every fork and every pull request stops producing installers;
 * * a secret a repository does not have reaches the job as `""`, not as
 *   nothing, and a configuration that took `""` for an identity would try to
 *   sign with it;
 * * half a set of notarization credentials must fail the build, because the
 *   alternative is an app that verifies on the build machine and is refused
 *   by Gatekeeper everywhere else;
 * * the test build (`YAM_APP_TEST_BUILD=1`) is what the suites package, and a
 *   signing identity in someone's shell must not reach it.
 *
 * So `apps/desktop/forge.config.ts` is loaded, for real, under each environment,
 * and the configuration Forge would receive is read back. Each load has its own
 * query string: the configuration decides at module scope, and the module cache
 * would otherwise hand every case the first case's answer.
 *
 * The release workflow is read as well, for the two things a YAML edit breaks
 * without any build failing: the Intel leg, and which steps can see a secret.
 */
import { afterEach, describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { parse } from "yaml";
import { fromRoot } from "../src/repo.js";

/** Every variable `forge.config.ts` reads to decide about signing. */
const SIGNING_VARIABLES = [
  "APPLE_SIGNING_IDENTITY",
  "APPLE_KEYCHAIN",
  "APPLE_ID",
  "APPLE_APP_SPECIFIC_PASSWORD",
  "APPLE_TEAM_ID",
  "APPLE_API_KEY",
  "APPLE_API_KEY_ID",
  "APPLE_API_ISSUER",
  "WINDOWS_CERTIFICATE_FILE",
  "WINDOWS_CERTIFICATE_PASSWORD",
  "YAM_APP_TEST_BUILD",
  "YAM_ADHOC_NODE_CONSTRAINT",
] as const;

const APPLE_ID_ENV = {
  APPLE_SIGNING_IDENTITY: "Developer ID Application: Svatah Labs (TEAM123456)",
  APPLE_ID: "release@example.com",
  APPLE_APP_SPECIFIC_PASSWORD: "abcd-efgh-ijkl-mnop",
  APPLE_TEAM_ID: "TEAM123456",
};
const API_KEY_ENV = {
  APPLE_API_KEY: "/tmp/AuthKey_ABC123.p8",
  APPLE_API_KEY_ID: "ABC123",
  APPLE_API_ISSUER: "c055ca8c-e5a8-4836-b61d-aa5794eeb3f4",
};
const WINDOWS_ENV = {
  WINDOWS_CERTIFICATE_FILE: "C:\\certs\\yam.pfx",
  WINDOWS_CERTIFICATE_PASSWORD: "pfx-password",
};

interface Maker {
  name: string;
  platforms: string[];
  configOrConfigFetcher: Record<string, unknown>;
}
interface LoadedConfig {
  outDir?: string;
  packagerConfig: Record<string, unknown> & {
    afterCopyExtraResources?: ((buildPath: string, version: string, platform: string, arch: string, done: (error?: Error | null) => void) => void)[];
    osxSign?: {
      identity?: string;
      keychain?: string;
      continueOnError?: boolean;
      identityValidation?: boolean;
      optionsForFile?: (path: string) => { hardenedRuntime?: boolean; entitlements?: string; additionalArguments?: string[] };
    };
    osxNotarize?: Record<string, string>;
    windowsSign?: Record<string, string>;
    extendInfo?: Record<string, string>;
  };
  makers: Maker[];
}

const saved = new Map<string, string | undefined>();
let loads = 0;
const PLATFORM = Object.getOwnPropertyDescriptor(process, "platform")!;

/**
 * The configuration Forge would get, under exactly `env` and nothing inherited.
 * Every signing variable not named is removed first, so a developer's shell or
 * a CI job cannot make a case pass or fail.
 */
async function configWith(env: Partial<Record<(typeof SIGNING_VARIABLES)[number], string>>, platform?: NodeJS.Platform): Promise<LoadedConfig> {
  for (const name of SIGNING_VARIABLES) {
    if (!saved.has(name)) saved.set(name, process.env[name]);
    delete process.env[name];
  }
  Object.assign(process.env, env);
  // The platform the configuration is for: Forge packages for the one it runs on (W5-51).
  if (platform !== undefined) Object.defineProperty(process, "platform", { ...PLATFORM, value: platform });
  loads += 1;
  const url = `${pathToFileURL(fromRoot("apps/desktop/forge.config.ts")).href}?case=${String(loads)}`;
  const module = (await import(/* @vite-ignore */ url)) as { default: LoadedConfig };
  return module.default;
}

afterEach(() => {
  Object.defineProperty(process, "platform", PLATFORM);
  for (const [name, value] of saved) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  saved.clear();
});

const maker = (config: LoadedConfig, name: string): Maker => {
  const found = config.makers.find((one) => one.name === name);
  expect(found, `no ${name} maker`).toBeDefined();
  return found!;
};

describe("signing is off unless the environment asks", () => {
  it("has no signing keys at all without the environment", async () => {
    const config = await configWith({});
    for (const key of ["osxSign", "osxNotarize", "windowsSign"]) {
      expect(Object.keys(config.packagerConfig), `packagerConfig.${key} without any signing variable`).not.toContain(key);
    }
    // Automation's purpose string is every build's, signed or not (YB-28).
    expect(config.packagerConfig.extendInfo).toHaveProperty("NSAppleEventsUsageDescription");
    expect(maker(config, "squirrel").configOrConfigFetcher).not.toHaveProperty("windowsSign");
    expect(maker(config, "dmg").configOrConfigFetcher).not.toHaveProperty("additionalDMGOptions");
  });

  it("reads an empty value as unset, which is what a missing Actions secret expands to", async () => {
    const empty = Object.fromEntries(SIGNING_VARIABLES.filter((name) => name !== "YAM_APP_TEST_BUILD").map((name) => [name, ""]));
    const config = await configWith(empty);
    expect(config.packagerConfig).not.toHaveProperty("osxSign");
    expect(config.packagerConfig).not.toHaveProperty("osxNotarize");
    expect(config.packagerConfig).not.toHaveProperty("windowsSign");
  });
});

describe("macOS: Developer ID and notarization", () => {
  it("signs with the hardened runtime and the app's entitlements, and notarizes with an Apple ID", async () => {
    const config = await configWith({ ...APPLE_ID_ENV, APPLE_KEYCHAIN: "/tmp/yam-signing.keychain-db" });
    const sign = config.packagerConfig.osxSign!;
    expect(sign.identity).toBe(APPLE_ID_ENV.APPLE_SIGNING_IDENTITY);
    expect(sign.keychain).toBe("/tmp/yam-signing.keychain-db");
    // @electron/packager defaults this to true: a failed signature would be a warning and a green build.
    expect(sign.continueOnError).toBe(false);
    // A Developer ID identity is checked by @electron/osx-sign before anything is signed.
    expect(sign).not.toHaveProperty("identityValidation");

    const app = sign.optionsForFile!("/out/Yam-darwin-arm64/Yam.app");
    expect(app.hardenedRuntime).toBe(true);
    expect(app.entitlements).toBe(fromRoot("apps/desktop/build/entitlements.mac.plist"));
    // The typed helpers keep Chromium's narrower defaults.
    const renderer = sign.optionsForFile!("/out/Yam.app/Contents/Frameworks/Yam Helper (Renderer).app");
    expect(renderer.hardenedRuntime).toBe(true);
    expect(renderer).not.toHaveProperty("entitlements");
    // The capture helper has a set of its own, never the app's.
    expect(sign.optionsForFile!("/out/Yam.app/Contents/Helpers/yam-capture")).toEqual({
      hardenedRuntime: true,
      entitlements: fromRoot("apps/desktop/build/entitlements.mac.capture.plist"),
      additionalArguments: ["--launch-constraint-responsible", fromRoot("apps/desktop/build/launch-constraint.node.plist")],
    });

    expect(config.packagerConfig.osxNotarize).toEqual({
      appleId: APPLE_ID_ENV.APPLE_ID,
      appleIdPassword: APPLE_ID_ENV.APPLE_APP_SPECIFIC_PASSWORD,
      teamId: APPLE_ID_ENV.APPLE_TEAM_ID,
    });
    expect(config.packagerConfig.extendInfo).toHaveProperty("NSAppleEventsUsageDescription");
    expect(maker(config, "dmg").configOrConfigFetcher["additionalDMGOptions"]).toEqual({
      "code-sign": { "signing-identity": APPLE_ID_ENV.APPLE_SIGNING_IDENTITY },
    });
  });

  it("notarizes with an App Store Connect API key, preferring it when both are set", async () => {
    const config = await configWith({ ...APPLE_ID_ENV, ...API_KEY_ENV });
    expect(config.packagerConfig.osxSign).toBeDefined();
    expect(config.packagerConfig.osxNotarize).toEqual({
      appleApiKey: API_KEY_ENV.APPLE_API_KEY,
      appleApiKeyId: API_KEY_ENV.APPLE_API_KEY_ID,
      appleApiIssuer: API_KEY_ENV.APPLE_API_ISSUER,
    });
  });

  it("refuses half a set of notarization credentials rather than ship an app Gatekeeper refuses", async () => {
    await expect(
      configWith({ APPLE_SIGNING_IDENTITY: APPLE_ID_ENV.APPLE_SIGNING_IDENTITY, APPLE_ID: APPLE_ID_ENV.APPLE_ID }),
    ).rejects.toThrow(/Notarization credentials are incomplete: only APPLE_ID set/);
  });

  it("does not notarize without an identity, because notarizing needs a signature", async () => {
    const { APPLE_SIGNING_IDENTITY: _identity, ...credentials } = APPLE_ID_ENV;
    const config = await configWith({ ...credentials, ...API_KEY_ENV });
    expect(config.packagerConfig).not.toHaveProperty("osxSign");
    expect(config.packagerConfig).not.toHaveProperty("osxNotarize");
  });

  it("keeps the entitlements in the repository, with only the exceptions it explains", () => {
    const plist = fromRoot("apps/desktop/build/entitlements.mac.plist");
    expect(existsSync(plist)).toBe(true);
    /*
     * The root `.gitignore` ignores every `build/` directory. A plist that
     * exists here and is ignored is missing from every checkout, and the
     * release job's signed build then stops at "entitlements do not exist".
     */
    const ignored = spawnSync("git", ["check-ignore", "-q", "apps/desktop/build/entitlements.mac.plist"], {
      cwd: fromRoot("."),
    });
    expect(
      ignored.status,
      "apps/desktop/build/entitlements.mac.plist is git-ignored; add `!apps/desktop/build/` to .gitignore",
    ).not.toBe(0);
    const keys = [...readFileSync(plist, "utf8").matchAll(/<key>([^<]+)<\/key>/g)].map((match) => match[1]).sort();
    expect(keys, "each entitlement is explained in the plist; change both together").toEqual([
      "com.apple.security.automation.apple-events",
      "com.apple.security.cs.allow-jit",
    ]);
  });
});

describe("macOS: a local signing identity (not Developer ID)", () => {
  /*
   * A self-signed identity has no Team ID. Under the hardened runtime, library
   * validation lets a process load only code with its own Team ID or Apple's,
   * so an app signed with one died at launch in dyld: "mapping process and
   * mapped file (non-platform) have different Team IDs" for its own Electron
   * Framework (0.2.2, the macOS guest, 2026-11-26). Such a build gets
   * `disable-library-validation`, and a Developer ID build never does.
   * Shown failing on d7babad6: every identity got the strict set.
   */
  const LOCAL = { APPLE_SIGNING_IDENTITY: "Yam Local Signing" };
  const plistKeys = (path: string): string[] => [...readFileSync(fromRoot(path), "utf8").matchAll(/<key>([^<]+)<\/key>/g)].map((match) => match[1]!).sort();

  it("signs the app and its plain helper with the local entitlements, and the GPU and renderer helpers with the local helper set", async () => {
    const sign = (await configWith(LOCAL)).packagerConfig.osxSign!;
    expect(sign.identity).toBe("Yam Local Signing");
    expect(sign.continueOnError).toBe(false);
    const app = sign.optionsForFile!("/out/Yam-darwin-arm64/Yam.app");
    expect(app).toEqual({ hardenedRuntime: true, entitlements: fromRoot("apps/desktop/build/entitlements.mac.local.plist") });
    expect(sign.optionsForFile!("/out/Yam.app/Contents/Frameworks/Yam Helper.app").entitlements).toBe(fromRoot("apps/desktop/build/entitlements.mac.local.plist"));
    for (const helper of ["GPU", "Renderer"]) {
      expect(sign.optionsForFile!(`/out/Yam.app/Contents/Frameworks/Yam Helper (${helper}).app`), helper).toEqual({
        hardenedRuntime: true,
        entitlements: fromRoot("apps/desktop/build/entitlements.mac.local-helper.plist"),
      });
    }
    // The plugin helper's default already turns library validation off.
    expect(sign.optionsForFile!("/out/Yam.app/Contents/Frameworks/Yam Helper (Plugin).app")).toEqual({ hardenedRuntime: true });
  });

  it("signs the capture helper with a set of its own, which has no entitlement, and only the file at the helper's own place", async () => {
    const sign = (await configWith(LOCAL)).packagerConfig.osxSign!;
    // Only Yam may start it (LV-16), whether or not a second Node is there.
    const capture = {
      hardenedRuntime: true,
      entitlements: fromRoot("apps/desktop/build/entitlements.mac.capture.plist"),
      additionalArguments: ["--launch-constraint-responsible", fromRoot("apps/desktop/build/launch-constraint.node.plist")],
    };
    expect(sign.optionsForFile!("/out/Yam.app/Contents/Helpers/yam-capture")).toEqual(capture);
    expect(sign.optionsForFile!("/out/Yam Test.app/Contents/Helpers/yam-capture")).toEqual(capture);
    const app = { hardenedRuntime: true, entitlements: fromRoot("apps/desktop/build/entitlements.mac.local.plist") };
    expect(sign.optionsForFile!("/out/Yam.app/Contents/Resources/yam/yam-capture")).toEqual(app);
    expect(sign.optionsForFile!("/out/Yam.app/Contents/Helpers/yam-capture-other")).toEqual(app);
    expect(plistKeys("apps/desktop/build/entitlements.mac.capture.plist")).toEqual([]);
  });

  it("copies the staged capture helper into Contents/Helpers on macOS, stops the build when it is not staged, and does nothing elsewhere", async () => {
    const copy = (await configWith({})).packagerConfig.afterCopyExtraResources![0]!;
    const staged = fromRoot("apps/desktop/.stage/helpers/yam-capture");
    const root = mkdtempSync(join(tmpdir(), "yam-forge-helper-"));
    const copied = (platform: string): Promise<Error | undefined> =>
      new Promise((done) => copy(root, "0", platform, "arm64", (error) => done(error ?? undefined)));
    try {
      expect(await copied("linux")).toBeUndefined();
      expect(readdirSync(root)).toEqual([]);
      const error = await copied("darwin");
      if (existsSync(staged)) {
        expect(error).toBeUndefined();
        expect(readFileSync(join(root, "Yam.app", "Contents", "Helpers", "yam-capture")).equals(readFileSync(staged))).toBe(true);
      } else {
        expect(error?.message).toContain("stage-capture-helper");
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("does not ask `security find-identity -v` about it, whose basic policy a certificate trusted for code signing alone does not pass", async () => {
    expect((await configWith(LOCAL)).packagerConfig.osxSign!.identityValidation).toBe(false);
  });

  it("gives the local sets exactly the strict exceptions plus library validation off, and leaves the release's file without it", () => {
    expect(plistKeys("apps/desktop/build/entitlements.mac.local.plist")).toEqual([...plistKeys("apps/desktop/build/entitlements.mac.plist"), "com.apple.security.cs.disable-library-validation"].sort());
    expect(plistKeys("apps/desktop/build/entitlements.mac.local-helper.plist")).toEqual(["com.apple.security.cs.allow-jit", "com.apple.security.cs.disable-library-validation"]);
    expect(plistKeys("apps/desktop/build/entitlements.mac.plist")).not.toContain("com.apple.security.cs.disable-library-validation");
  });

  it("knows a Developer ID identity by its name, or by a hash `security` names as one, and calls an unknown hash Developer ID (the strict set)", async () => {
    const { developerId } = (await import(/* @vite-ignore */ `${pathToFileURL(fromRoot("apps/desktop/forge.config.ts")).href}?case=dev-id`)) as {
      developerId: (identity: string, listing: () => string) => boolean;
    };
    const listing = () =>
      '  1) 98815C3FF776656DBD231D22BBE658C4739F5908 "Yam Local Signing"\n  2) 0123456789ABCDEF0123456789ABCDEF01234567 "Developer ID Application: Svatah Labs (TEAM123456)"\n     2 valid identities found\n';
    expect(developerId("Developer ID Application: Svatah Labs (TEAM123456)", listing)).toBe(true);
    expect(developerId("Yam Local Signing", listing)).toBe(false);
    expect(developerId("Apple Development: someone@example.com (ABCDE12345)", listing)).toBe(false);
    expect(developerId("98815c3ff776656dbd231d22bbe658c4739f5908", listing)).toBe(false);
    expect(developerId("0123456789ABCDEF0123456789ABCDEF01234567", listing)).toBe(true);
    expect(developerId("FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF", listing)).toBe(true);
  });
});

describe("Windows: Authenticode", () => {
  it("signs the app with the packager and the installer with Squirrel, from the same certificate", async () => {
    const config = await configWith(WINDOWS_ENV);
    expect(config.packagerConfig.windowsSign).toMatchObject({
      certificateFile: WINDOWS_ENV.WINDOWS_CERTIFICATE_FILE,
      certificatePassword: WINDOWS_ENV.WINDOWS_CERTIFICATE_PASSWORD,
    });
    expect(maker(config, "squirrel").configOrConfigFetcher["windowsSign"]).toEqual(config.packagerConfig.windowsSign);
    expect(config.packagerConfig).not.toHaveProperty("osxSign");
  });
});

describe("the test build", () => {
  it("is never signed, whatever the environment holds", async () => {
    const config = await configWith({ ...APPLE_ID_ENV, ...API_KEY_ENV, ...WINDOWS_ENV, YAM_APP_TEST_BUILD: "1" }, "darwin");
    expect(config.packagerConfig["name"]).toBe("Yam Test");
    for (const key of ["osxSign", "osxNotarize", "windowsSign"]) {
      expect(Object.keys(config.packagerConfig), `the test build has packagerConfig.${key}`).not.toContain(key);
    }
    expect(maker(config, "squirrel").configOrConfigFetcher).not.toHaveProperty("windowsSign");
    expect(maker(config, "dmg").configOrConfigFetcher).not.toHaveProperty("additionalDMGOptions");
  });
});

/*
 * BN-1 (2026-12-23). Another program running as the person could start the
 * Node inside Yam.app so that it answered to macOS for itself, and macOS then
 * answered its Screen Recording requests as Yam. Signed with a launch
 * constraint on its responsible process, macOS starts that Node only when the
 * process responsible for it is signed as `com.svatah.yam` (measured in a
 * macOS 27.2.1 guest under "Yam Local Signing"). Forge signs it so for a build
 * with an identity, on that one file, and only in an app that also carries the
 * second Node that every other program runs. The test build is never
 * constrained: its suites start its Node from test processes. An ad-hoc build
 * is constrained only when asked, until a guest shows that macOS honours the
 * constraint under an ad-hoc signature.
 */
describe("macOS: the launch constraint on the app's own Node (BN-1)", () => {
  const CONSTRAINT = fromRoot("apps/desktop/build/launch-constraint.node.plist");
  const made: string[] = [];
  afterEach(() => {
    for (const one of made.splice(0)) rmSync(one, { recursive: true, force: true });
  });

  /**
   * A path as the signing step is handed it. Signing happens on a Mac alone, so the path has a Mac's separators
   * whichever computer runs these cases; on Windows a path made with `join` would otherwise never be the Node's.
   */
  const asSigned = (path: string): string => path.split(sep).join("/");

  /** A packaged app's Resources, with the app's own Node and (unless told not) the compressed second one beside it. */
  function appWith(secondNode = true): { app: string; node: string } {
    const root = mkdtempSync(join(tmpdir(), "yam-forge-constraint-"));
    made.push(root);
    const app = join(root, "Yam.app");
    const yam = join(app, "Contents", "Resources", "yam");
    mkdirSync(yam, { recursive: true });
    writeFileSync(join(yam, "node"), "");
    if (secondNode) {
      writeFileSync(join(yam, "runtime-node.gz"), "");
      writeFileSync(join(yam, "runtime-node.sha256"), "");
    }
    return { app, node: asSigned(join(yam, "node")) };
  }

  it("names the responsible process by Yam's own bundle id, and nothing else", async () => {
    const plist = readFileSync(CONSTRAINT, "utf8");
    expect([...plist.matchAll(/<key>([^<]+)<\/key>\s*<string>([^<]+)<\/string>/g)].map((one) => [one[1], one[2]])).toEqual([["signing-identifier", "com.svatah.yam"]]);
    expect((await configWith({}, "darwin")).packagerConfig["appBundleId"]).toBe("com.svatah.yam");
  });

  it("signs the Node with it under a local identity and under Developer ID, with the app's entitlements", async () => {
    const { node } = appWith();
    const local = (await configWith({ APPLE_SIGNING_IDENTITY: "Yam Local Signing" })).packagerConfig.osxSign!;
    expect(local.optionsForFile!(node)).toEqual({
      hardenedRuntime: true,
      entitlements: fromRoot("apps/desktop/build/entitlements.mac.local.plist"),
      additionalArguments: ["--launch-constraint-responsible", CONSTRAINT],
    });
    const release = (await configWith(APPLE_ID_ENV)).packagerConfig.osxSign!;
    expect(release.optionsForFile!(node)).toEqual({
      hardenedRuntime: true,
      entitlements: fromRoot("apps/desktop/build/entitlements.mac.plist"),
      additionalArguments: ["--launch-constraint-responsible", CONSTRAINT],
    });
  });

  it("signs nothing else with it", async () => {
    const { app } = appWith();
    const sign = (await configWith({ APPLE_SIGNING_IDENTITY: "Yam Local Signing" })).packagerConfig.osxSign!;
    for (const path of [
      app,
      join(app, "Contents", "MacOS", "Yam"),
      join(app, "Contents", "Resources", "yam", "runtime-node.gz"),
      join(app, "Contents", "Resources", "yam", "node-LICENSE"),
      join(app, "Contents", "Resources", "yam", "node_modules", "x", "build", "Release", "addon.node"),
      join(app, "Contents", "Resources", "yam-mcp", "node"),
      join(app, "Contents", "Frameworks", "Yam Helper.app"),
      join(app, "Contents", "Frameworks", "Yam Helper (GPU).app"),
      join(app, "Contents", "Frameworks", "Yam Helper (Plugin).app"),
      join(app, "Contents", "Frameworks", "Electron Framework.framework"),
    ]) {
      expect(sign.optionsForFile!(asSigned(path)), path).not.toHaveProperty("additionalArguments");
    }
  });

  it("leaves the Node unconstrained in an app that carries no second Node: nothing else could run its yam command", async () => {
    const { node } = appWith(false);
    const sign = (await configWith({ APPLE_SIGNING_IDENTITY: "Yam Local Signing" })).packagerConfig.osxSign!;
    expect(sign.optionsForFile!(node)).toEqual({ hardenedRuntime: true, entitlements: fromRoot("apps/desktop/build/entitlements.mac.local.plist") });
  });

  /** The module's own exports, under exactly `env`. */
  async function forgeWith(env: Record<string, string>): Promise<{ adHocConstrainsNode: () => boolean; signAdHoc: (app: string, options?: { constrainNode?: boolean }) => void }> {
    await configWith(env as never, "darwin");
    loads += 1;
    return (await import(/* @vite-ignore */ `${pathToFileURL(fromRoot("apps/desktop/forge.config.ts")).href}?case=${String(loads)}`)) as never;
  }

  it("never constrains the test build, and an ad-hoc build only when asked", async () => {
    expect((await forgeWith({})).adHocConstrainsNode()).toBe(false);
    expect((await forgeWith({ YAM_ADHOC_NODE_CONSTRAINT: "1" })).adHocConstrainsNode()).toBe(true);
    expect((await forgeWith({ YAM_ADHOC_NODE_CONSTRAINT: "1", YAM_APP_TEST_BUILD: "1" })).adHocConstrainsNode()).toBe(false);
    // And with an identity the test build has no signing at all (above), so nothing to constrain with.
    const source = readFileSync(fromRoot("apps/desktop/forge.config.ts"), "utf8");
    expect(source).toMatch(/signAdHoc\(join\(output, `\$\{packaged\}\.app`\), \{ constrainNode: adHocConstrainsNode\(\) \}\)/);
  });

  describe.runIf(process.platform === "darwin")("with codesign, on a small app signed ad hoc", () => {
    /** A bundle codesign accepts: a program, an Info.plist, and the two Nodes' files in Resources/yam. */
    function smallApp(): { app: string; node: string } {
      const { app, node } = appWith();
      mkdirSync(join(app, "Contents", "MacOS"), { recursive: true });
      copyFileSync("/bin/echo", join(app, "Contents", "MacOS", "Small"));
      copyFileSync("/bin/echo", node);
      writeFileSync(
        join(app, "Contents", "Info.plist"),
        `<?xml version="1.0" encoding="UTF-8"?>\n<plist version="1.0"><dict><key>CFBundleIdentifier</key><string>com.svatah.yam</string>` +
          `<key>CFBundleExecutable</key><string>Small</string><key>CFBundlePackageType</key><string>APPL</string></dict></plist>\n`,
      );
      return { app, node };
    }
    const shown = (path: string): string => {
      const ran = spawnSync("codesign", ["-d", "--verbose=4", path], { encoding: "utf8" });
      return `${ran.stdout}${ran.stderr}`;
    };

    it("when asked, the Node carries the constraint after the whole app is signed, and the app verifies", async () => {
      const { app, node } = smallApp();
      (await forgeWith({})).signAdHoc(app, { constrainNode: true });
      expect(shown(node)).toContain("Has Responsible Launch Constraints");
      expect(shown(join(app, "Contents", "MacOS", "Small"))).not.toContain("Launch Constraints");
      expect(spawnSync("codesign", ["--verify", "--deep", "--strict", app]).status).toBe(0);
    });

    it("when not asked, nothing is constrained, as before", async () => {
      const { app, node } = smallApp();
      (await forgeWith({})).signAdHoc(app);
      expect(shown(node)).not.toContain("Launch Constraints");
      expect(spawnSync("codesign", ["--verify", "--deep", "--strict", app]).status).toBe(0);
    });

    it("signs the capture helper with the app, as code of its own", async () => {
      const { app } = smallApp();
      const helper = join(app, "Contents", "Helpers", "yam-capture");
      mkdirSync(join(app, "Contents", "Helpers"), { recursive: true });
      copyFileSync("/bin/echo", helper);
      (await forgeWith({})).signAdHoc(app);
      expect(shown(helper)).toContain("Signature=adhoc");
      expect(spawnSync("codesign", ["--verify", "--deep", "--strict", app]).status).toBe(0);
      expect(shown(helper)).not.toContain("Launch Constraints");
      // And, when asked, with the Node's constraint (LV-16), which signing the app deeply would have left off.
      (await forgeWith({})).signAdHoc(app, { constrainNode: true });
      expect(shown(helper)).toContain("Has Responsible Launch Constraints");
      expect(spawnSync("codesign", ["--verify", "--deep", "--strict", app]).status).toBe(0);
    });

    it("does not constrain the Node of an app that carries no second Node, even when asked", async () => {
      const { app, node } = smallApp();
      rmSync(join(app, "Contents", "Resources", "yam", "runtime-node.gz"));
      (await forgeWith({})).signAdHoc(app, { constrainNode: true });
      expect(shown(node)).not.toContain("Launch Constraints");
    });
  });
});

/*
 * W5-51: on Ubuntu 24.04 (g1), the test build packaged as "Yam Test-linux-arm64/Yam
 * Test" could not start: Chromium starts its sandbox helper by a path it
 * splits at spaces, "failed to execvp: …/out-test/Yam". On Linux the folder,
 * the executable and the Debian package's `bin` are `yam-test`; the product
 * name stays "Yam Test", which is what the window, Access and the data folder
 * say. The person's build, "Yam", has no space, and is as it was.
 */
describe("the Linux builds' folder and executable (W5-51)", () => {
  it("packages the test build as yam-test, with no space in its path, and keeps Yam Test as what it calls itself", async () => {
    const config = await configWith({ YAM_APP_TEST_BUILD: "1" }, "linux");
    const executable = String(config.packagerConfig["executableName"] ?? config.packagerConfig["name"]);
    expect(config.packagerConfig["name"]).toBe("yam-test");
    expect(executable).toBe("yam-test");
    /*
     * The Debian package's `bin` is the yam command (N7, Yam 0.2.5): /usr/bin/<name> runs the script forge writes beside
     * the executable, which runs the command line, or the executable the packager wrote when run alone on a desktop. The
     * desktop entry runs that executable itself (`appExecutable`); one that differs is a package whose icon runs nothing.
     */
    const deb = maker(config, "deb").configOrConfigFetcher["options"] as Record<string, unknown>;
    expect(deb).toMatchObject({ name: "yam-test", productName: "Yam Test", bin: "yam-command", appExecutable: executable });
    expect(config.outDir ?? "out").toBe("out-test");
  });

  it("leaves the person's build as Yam, which has no space to split at, and the macOS test build as Yam Test", async () => {
    const release = await configWith({}, "linux");
    expect(release.packagerConfig["name"]).toBe("Yam");
    expect(String(release.packagerConfig["executableName"] ?? release.packagerConfig["name"])).not.toMatch(/\s/);
    expect(maker(release, "deb").configOrConfigFetcher["options"] as Record<string, unknown>).toMatchObject({ bin: "yam-command", appExecutable: "Yam" });
    const mac = await configWith({ YAM_APP_TEST_BUILD: "1" }, "darwin");
    expect(mac.packagerConfig["name"]).toBe("Yam Test");
    expect(mac.packagerConfig).not.toHaveProperty("executableName");
  });
});

/*
 * W5-1058: on GNOME (g7, scale 2) Yam had a generic gear in the dock. A Linux
 * window has no icon unless it is given one, and the Debian package's desktop
 * entry named no window class, so the shell could not match Yam's windows to
 * the entry and its icon. Electron names a window's class after the product
 * ("Yam", "Yam Test").
 */
describe("Yam's icon on Linux (W5-1058)", () => {
  it("carries the app icon into a Linux package, as the file the window reads", async () => {
    const linux = await configWith({ YAM_APP_TEST_BUILD: "1" }, "linux");
    const extra = (linux.packagerConfig["extraResource"] ?? []) as string[];
    const icon = extra.find((one) => basename(one) === "app-icon.png");
    expect(icon, "no app-icon.png among the extra resources").toBeDefined();
    expect(existsSync(icon!)).toBe(true);
    const mac = await configWith({}, "darwin");
    expect((mac.packagerConfig["extraResource"] ?? []) as string[]).toEqual([".stage/yam", ".stage/yam-mcp"]);
  });

  it("names the window's class in the Debian package's desktop entry", async () => {
    for (const [env, product] of [[{ YAM_APP_TEST_BUILD: "1" }, "Yam Test"], [{}, "Yam"]] as const) {
      const deb = maker(await configWith(env, "linux"), "deb").configOrConfigFetcher["options"] as Record<string, unknown>;
      expect(deb["productName"]).toBe(product);
      const template = readFileSync(String(deb["desktopTemplate"]), "utf8");
      // The class Electron gives the windows, the package's name (W5-1074: apps/desktop/build/packaged-name.ts `linuxWindowClass`).
      expect(template).toMatch(/StartupWMClass=<%= name %>$/m);
      // Everything the maker's own entry said is still said, but Exec runs the app itself: /usr/bin/<name> is the yam command (N7, 0.2.5).
      for (const line of ["Name=<%= productName %>", "Exec=/usr/lib/<%= name %>/<%= appExecutable %> %U", "Icon=<%= name %>", "Type=Application", "MimeType=<%= mimeType.join(';') %>;"]) expect(template).toContain(line);
    }
  });
});

describe("the macOS makers", () => {
  it("make a DMG on macOS and keep the ZIP an updater downloads", async () => {
    const config = await configWith({});
    const dmg = maker(config, "dmg");
    expect(dmg.platforms).toEqual(["darwin"]);
    expect(dmg.configOrConfigFetcher).toMatchObject({ title: "Yam", format: "ULFO" });
    // No `name`: Forge then puts the version and arch in the file name, so two Macs' images cannot collide.
    expect(dmg.configOrConfigFetcher).not.toHaveProperty("name");
    expect(existsSync(String(dmg.configOrConfigFetcher["icon"]))).toBe(true);
    expect(maker(config, "zip").platforms).toContain("darwin");
  });
});

/* ── the release workflow ─────────────────────────────────────────────────── */

interface Step {
  name?: string;
  uses?: string;
  run?: string;
  if?: string;
  env?: Record<string, string>;
  with?: Record<string, string | boolean>;
}
interface Job {
  needs?: string[];
  env?: Record<string, string>;
  strategy?: { matrix?: { include?: Array<Record<string, string>>; os?: string[] } };
  steps: Step[];
}
const releaseText = readFileSync(fromRoot(".github", "workflows", "release.yml"), "utf8");
const release = parse(releaseText) as { env?: Record<string, string>; jobs: Record<string, Job> };
const installers = release.jobs["app-installers"]!;

/** The secrets a step's environment names, e.g. `APPLE_ID` for `${{ ... secrets.APPLE_ID ... }}`. */
const secretsOf = (values: Record<string, string> | undefined): string[] =>
  Object.values(values ?? {}).flatMap((value) => [...value.matchAll(/secrets\.([A-Z0-9_]+)/g)].map((match) => match[1]!));

const SIGNING_SECRET = /^(APPLE_|WINDOWS_CERTIFICATE)/;

describe("the release workflow's installers", () => {
  it("builds macOS on Apple silicon and on a native Intel runner, with an artifact name per arch", () => {
    const legs = installers.strategy?.matrix?.include ?? [];
    expect(legs).toContainEqual({ os: "macos-26", arch: "arm64" });
    const intel = legs.filter((leg) => leg["arch"] === "x64" && leg["os"]!.startsWith("macos"));
    expect(intel, "no Intel macOS leg").toHaveLength(1);
    // A native runner, not a cross-build from the arm64 one.
    expect(intel[0]!["os"]).toMatch(/intel/);
    expect(legs.map((leg) => leg["os"])).toEqual(expect.arrayContaining(["ubuntu-26.04", "windows-2025-vs2026"]));
    const upload = installers.steps.find((step) => step.uses?.startsWith("actions/upload-artifact"));
    expect(String(upload?.with?.["name"])).toContain("${{ matrix.arch }}");
  });

  it("builds Linux on x64 and on a native arm64 runner, so a release has a .deb for each (0.2.11)", () => {
    const legs = installers.strategy?.matrix?.include ?? [];
    const linux = legs.filter((leg) => leg["os"]!.startsWith("ubuntu"));
    expect(linux).toEqual([
      { os: "ubuntu-26.04", arch: "x64" },
      { os: "ubuntu-24.04-arm", arch: "arm64" },
    ]);
    // The packaging tools are installed by OS, not by arch, so the arm64 leg gets them too.
    const tools = installers.steps.find((step) => step.name === "Linux packaging tools");
    expect(tools?.if).toBe("runner.os == 'Linux'");
    expect(tools?.run).toContain("fakeroot");
  });

  it("hands the signing secrets to Make, and the certificates only to the steps that install them", () => {
    const make = installers.steps.find((step) => step.name === "Make");
    expect(make?.run).toContain("pnpm --filter @svatah/yam-desktop make");
    expect(secretsOf(make?.env).sort()).toEqual([
      "APPLE_API_ISSUER",
      "APPLE_API_KEY_ID",
      "APPLE_API_KEY_P8",
      "APPLE_APP_SPECIFIC_PASSWORD",
      "APPLE_ID",
      "APPLE_SIGNING_IDENTITY",
      "APPLE_TEAM_ID",
      "WINDOWS_CERTIFICATE_PASSWORD",
    ]);
    // Each narrowed to the runner that uses it.
    for (const [name, value] of Object.entries(make?.env ?? {})) {
      expect(value, `${name} reaches every runner`).toMatch(
        name.startsWith("APPLE_") ? /runner\.os == 'macOS'/ : /runner\.os == 'Windows'/,
      );
    }

    const holders = installers.steps.filter((step) => secretsOf(step.env).some((one) => SIGNING_SECRET.test(one)));
    expect(holders.map((step) => step.name).sort()).toEqual([
      "Install the Developer ID certificate",
      "Install the Windows code-signing certificate",
      "Make",
    ]);
    expect(secretsOf(installers.steps.find((step) => step.name === "Install the Developer ID certificate")?.env).sort()).toEqual([
      "APPLE_CERTIFICATE_P12",
      "APPLE_CERTIFICATE_PASSWORD",
    ]);
    expect(secretsOf(installers.steps.find((step) => step.name === "Install the Windows code-signing certificate")?.env)).toEqual([
      "WINDOWS_CERTIFICATE_P12",
    ]);
  });

  it("names no signing secret anywhere else: not in a job or workflow env, not in a script, not in another job", () => {
    expect(secretsOf(release.env).filter((one) => SIGNING_SECRET.test(one))).toEqual([]);
    for (const [name, job] of Object.entries(release.jobs)) {
      expect(secretsOf(job.env).filter((one) => SIGNING_SECRET.test(one)), `${name} has signing secrets in its env`).toEqual([]);
      for (const step of job.steps) {
        expect(step.run ?? "", `a script in ${name} interpolates a signing secret`).not.toMatch(/secrets\.(APPLE_|WINDOWS_)/);
      }
    }
    // Every mention in the file is one of the step environments counted above.
    const mentions = [...releaseText.matchAll(/secrets\.(APPLE_[A-Z0-9_]+|WINDOWS_CERTIFICATE[A-Z0-9_]*)/g)].length;
    const inSteps = installers.steps.flatMap((step) => secretsOf(step.env)).filter((one) => SIGNING_SECRET.test(one)).length;
    expect(mentions).toBe(inSteps);
  });

  it("says whether what it made is signed, from the files rather than from the secrets", () => {
    const verdict = installers.steps.find((step) => step.name === "Signed or unsigned");
    expect(verdict?.run).toContain("codesign");
    expect(verdict?.run).toContain("Get-AuthenticodeSignature");
    expect(verdict?.run).toContain("UNSIGNED");
  });
});

/* ── what a release ships (0.2.9) ─────────────────────────────────────────── */

describe("what a release ships (docs/spec/computer-control/release-0.2.9.md)", () => {
  const assets = release.jobs["release-assets"]!;
  const collect = assets?.steps.find((step) => step.name === "Collect what the release ships, and SHA256SUMS");
  const attaches = (job: Job): Step[] => job.steps.filter((step) => step.uses?.startsWith("softprops/action-gh-release"));

  it("builds Windows, as a workflow artifact, and attaches no installer from the matrix itself", () => {
    expect((installers.strategy?.matrix?.include ?? []).map((leg) => leg["os"])).toContain("windows-2025-vs2026");
    expect(attaches(installers)).toEqual([]);
  });

  it("attaches the installers from one job, after every leg, and only on a tag", () => {
    expect(assets?.needs).toEqual(["app-installers", "eval-reports", "tarballs"]);
    const attach = attaches(assets);
    expect(attach).toHaveLength(1);
    expect(attach[0]!.if).toBe("startsWith(github.ref, 'refs/tags/')");
    expect(String(attach[0]!.with?.["files"]).split("\n").map((line) => line.trim()).filter(Boolean)).toEqual([
      "release-assets/*",
      "reports/*.md",
      "tarballs/*.tgz",
    ]);
    expect(attach[0]!.with?.["fail_on_unmatched_files"]).toBe(true);
    expect(release.jobs["publish"]?.needs).toContain("release-assets");
  });

  it("makes a draft, from the one job that attaches anything (0.2.11 §3)", () => {
    const attachingJobs = Object.entries(release.jobs)
      .filter(([, job]) => attaches(job).length > 0)
      .map(([name]) => name);
    expect(attachingJobs, "a second job attaching would make the release before the rest is ready").toEqual([
      "release-assets",
    ]);
    expect(attaches(assets)[0]!.with?.["draft"]).toBe(true);
    const downloads = assets!.steps.filter((step) => step.uses?.startsWith("actions/download-artifact"));
    expect(downloads.map((step) => step.with?.["name"] ?? step.with?.["pattern"])).toEqual([
      "app-installers-*",
      "eval-reports",
      "tarballs-node-22",
    ]);
    expect(downloads.map((step) => step.with?.["path"])).toEqual(["installers", "reports", "tarballs"]);
  });

  it("collects exactly one arm64 zip, one Intel zip, one amd64 .deb, one arm64 .deb, and the install script, and nothing for Windows", () => {
    const run = collect?.run ?? "";
    for (const one of [
      "one 'Yam-darwin-arm64-*.zip'",
      "one 'Yam-darwin-x64-*.zip'",
      "one 'yam_*_amd64.deb'",
      "one 'yam_*_arm64.deb'",
    ]) {
      expect(run).toContain(one);
    }
    expect(run).toContain("cp scripts/install-yam-macos.sh release-assets/");
    // `one` fails unless it finds exactly one file.
    expect(run).toMatch(/grep -c \.\)" != "1" \]/);
    expect(run).not.toMatch(/\.dmg|Setup\.exe|nupkg|squirrel|win32|\.rpm/i);
    const download = assets?.steps.find((step) => step.uses?.startsWith("actions/download-artifact"));
    expect(download?.with?.["pattern"]).toBe("app-installers-*");
  });

  it("writes SHA256SUMS over the five files, in the format the script and `sha256sum --check` read, and checks it", () => {
    const run = collect?.run ?? "";
    expect(run).toContain(
      "sha256sum Yam-darwin-arm64-*.zip Yam-darwin-x64-*.zip yam_*_amd64.deb yam_*_arm64.deb install-yam-macos.sh > SHA256SUMS",
    );
    expect(run).toContain("sha256sum --check SHA256SUMS");
  });

  it("gives the release page the notes scripts/release-notes.mjs writes, checked against the tag, and no fixed body (0.2.11)", () => {
    const notes = assets?.steps.find((step) => step.name === "Release notes from the CHANGELOG");
    expect(notes?.if, "the notes are written on every run, so a dispatch proves they exist").toBeUndefined();
    expect(notes?.run).toContain('node scripts/release-notes.mjs --tag "$GITHUB_REF_NAME" > release-notes.md');
    expect(notes?.run).toContain("set -euo pipefail");
    const attach = attaches(assets)[0]!;
    expect(attach.with?.["body_path"]).toBe("release-notes.md");
    expect(attach.with?.["body"]).toBeUndefined();
    // The one call that makes the draft writes its text: nothing to append to (0.2.11 §3).
    expect(attach.with?.["append_body"]).toBeUndefined();
    // Before the attach, and not inside what it attaches.
    expect(assets!.steps.indexOf(notes!)).toBeLessThan(assets!.steps.indexOf(attach));
    expect(String(attach.with?.["files"])).not.toContain("release-notes");
  });

  it("ships the zip the install script looks for: Forge's zip maker names it Yam-darwin-<arch>-<version>.zip", async () => {
    const script = readFileSync(fromRoot("scripts", "install-yam-macos.sh"), "utf8");
    expect(script).toContain("Yam-darwin-${arch}-");
    const config = await configWith({}, "darwin");
    expect(config.makers.some((maker) => maker.name === "zip" && maker.platforms?.includes("darwin"))).toBe(true);
  });
});
