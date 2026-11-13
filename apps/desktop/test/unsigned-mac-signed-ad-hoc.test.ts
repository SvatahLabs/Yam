/**
 * An unsigned macOS build ends with a valid ad-hoc signature, and asks for
 * Automation in words of its own (YB-28).
 *
 * The UAT 2 re-run of 0.2.0: `codesign --verify` on the installed app exited 1,
 * "invalid Info.plist (plist or signature have been modified)". tccd could not
 * compute its designated requirement and refused every Apple event it sent, and
 * the `ax` route was refused as "Accessibility denied". The fuses plugin signs
 * `Electron.app` ad hoc in `packageAfterCopy`; @electron/packager then rewrites
 * Info.plist, renames the app and copies the bundled CLI in, and signs nothing.
 *
 * `forge.config.ts` is loaded for real, under exactly the environment each case
 * names, and its `postPackage` hook is run on a small bundle that has been
 * through the same thing: signed, then its Info.plist edited.
 */
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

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
] as const;

interface PostPackage {
  (config: unknown, options: { platform: string; arch: string; outputPaths: string[] }): Promise<void>;
}
interface LoadedConfig {
  hooks?: { postPackage?: PostPackage };
  packagerConfig: { name?: string; extendInfo?: Record<string, string> };
}

const saved = new Map<string, string | undefined>();
let loads = 0;
const made: string[] = [];

async function configWith(env: Partial<Record<(typeof SIGNING_VARIABLES)[number], string>>): Promise<LoadedConfig> {
  for (const name of SIGNING_VARIABLES) {
    if (!saved.has(name)) saved.set(name, process.env[name]);
    delete process.env[name];
  }
  Object.assign(process.env, env);
  loads += 1;
  const url = `${new URL("../forge.config.ts", import.meta.url).href}?yb28=${String(loads)}`;
  return ((await import(/* @vite-ignore */ url)) as { default: LoadedConfig }).default;
}

afterEach(() => {
  for (const [name, value] of saved) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  saved.clear();
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const plist = (identifier: string): string =>
  `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleExecutable</key><string>Yam</string>
<key>CFBundleIdentifier</key><string>${identifier}</string>
<key>CFBundlePackageType</key><string>APPL</string>
</dict></plist>
`;

/** `<out>/Yam-darwin-arm64/Yam.app`, signed ad hoc and then edited, the way the packager leaves it. */
function packagedBundle(name: string): { output: string; app: string } {
  const root = mkdtempSync(join(tmpdir(), "yam-yb28-"));
  made.push(root);
  const output = join(root, "Yam-darwin-arm64");
  const app = join(output, `${name}.app`);
  mkdirSync(join(app, "Contents", "MacOS"), { recursive: true });
  mkdirSync(join(app, "Contents", "Resources"), { recursive: true });
  copyFileSync("/usr/bin/true", join(app, "Contents", "MacOS", "Yam"));
  writeFileSync(join(app, "Contents", "Info.plist"), plist("com.github.Electron"));
  expect(spawnSync("codesign", ["--force", "--deep", "--sign", "-", app]).status).toBe(0);
  // What @electron/packager does after the fuses plugin's signature: a new identity, and the CLI copied in.
  writeFileSync(join(app, "Contents", "Info.plist"), plist("com.svatah.yam"));
  writeFileSync(join(app, "Contents", "Resources", "yam"), "#!/bin/sh\n");
  return { output, app };
}

describe("NSAppleEventsUsageDescription is in every macOS build's Info.plist (YB-28)", () => {
  it("in the unsigned build", async () => {
    const config = await configWith({});
    expect(config.packagerConfig.extendInfo?.["NSAppleEventsUsageDescription"]).toMatch(/System Events/);
  });

  it("in the test build", async () => {
    const config = await configWith({ YAM_APP_TEST_BUILD: "1" });
    expect(config.packagerConfig.extendInfo?.["NSAppleEventsUsageDescription"]).toMatch(/System Events/);
  });
});

describe.runIf(process.platform === "darwin")("an unsigned macOS build is signed ad hoc once packaged (YB-28)", () => {
  it("leaves a bundle that verifies, with a designated requirement", async () => {
    const config = await configWith({});
    const { output, app } = packagedBundle(config.packagerConfig.name ?? "Yam");
    // The bug, as it was found.
    const broken = spawnSync("codesign", ["--verify", "--deep", "--strict", app], { encoding: "utf8" });
    expect(broken.status).not.toBe(0);
    expect(broken.stderr).toMatch(/invalid Info\.plist|modified|sealed resource/);

    expect(config.hooks?.postPackage, "forge.config.ts has no postPackage hook").toBeTypeOf("function");
    await config.hooks!.postPackage!(config, { platform: "darwin", arch: "arm64", outputPaths: [output] });

    const verified = spawnSync("codesign", ["--verify", "--deep", "--strict", app], { encoding: "utf8" });
    expect(verified.status, verified.stderr).toBe(0);
    const requirement = spawnSync("codesign", ["-d", "-r-", app], { encoding: "utf8" });
    expect(requirement.status).toBe(0);
    expect(`${requirement.stdout}${requirement.stderr}`).toMatch(/designated => /);
  });

  it("signs the test build too: its name, its bundle", async () => {
    const config = await configWith({ YAM_APP_TEST_BUILD: "1" });
    const { output, app } = packagedBundle(config.packagerConfig.name ?? "");
    await config.hooks!.postPackage!(config, { platform: "darwin", arch: "arm64", outputPaths: [output] });
    expect(spawnSync("codesign", ["--verify", "--deep", "--strict", app]).status).toBe(0);
  });

  it("leaves a build with an identity to @electron/osx-sign, and other platforms alone", async () => {
    const signed = await configWith({ APPLE_SIGNING_IDENTITY: "Developer ID Application: Svatah Labs (TEAM123456)" });
    const missing = [join(tmpdir(), "yam-yb28-not-there")];
    await expect(signed.hooks!.postPackage!(signed, { platform: "darwin", arch: "arm64", outputPaths: missing })).resolves.toBeUndefined();
    const unsigned = await configWith({});
    await expect(unsigned.hooks!.postPackage!(unsigned, { platform: "linux", arch: "x64", outputPaths: missing })).resolves.toBeUndefined();
  });
});
