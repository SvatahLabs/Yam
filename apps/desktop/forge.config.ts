/**
 * Electron Forge, with the Vite plus TypeScript layout (T3.6, LLD §13.6).
 *
 * Three entry points, because an Electron application is three programs: the
 * main process (Node), the preload script (both sides, and the only code that
 * is), and the renderer (a browser). Keeping them separate in the build is what
 * keeps them separate at run time.
 *
 * ## The fuses
 *
 * `@electron/fuses` flips the run-time switches Electron's security checklist
 * asks for, in the packaged binary rather than in a code path someone could
 * forget. `RunAsNode` off is the important one: with it on, the packaged app can
 * be re-launched as a plain Node process with the app's own privileges.
 *
 * ## Signing
 *
 * Off unless the environment asks, and never for the test build; without an
 * identity a macOS build is still signed ad hoc once packaged, so that its
 * signature verifies (YB-28, `signAdHoc`). What the
 * owner creates, the secret names, and how to check a signed build by hand are
 * in `docs/project/signing.md`; `tools/repo-checks/test/installers.test.ts`
 * loads this file under each environment and holds it to that.
 */
import { spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { MakerDeb } from "@electron-forge/maker-deb";
import { MakerDMG } from "@electron-forge/maker-dmg";
import { MakerSquirrel } from "@electron-forge/maker-squirrel";
import { MakerZIP } from "@electron-forge/maker-zip";
import { FusesPlugin } from "@electron-forge/plugin-fuses";
import { VitePlugin } from "@electron-forge/plugin-vite";
import { FuseV1Options, FuseVersion } from "@electron/fuses";
import type { ForgeConfig, ForgePackagerOptions } from "@electron-forge/shared-types";
import { TEST_BUNDLE_ID, TEST_PRODUCT_NAME, linuxPackageName, packagedManifest, packagerName } from "./build/packaged-name.js";
import { LINUX_COMMAND, linuxYamCommand } from "./build/yam-command.js";

/**
 * The test build's own identity (P10-F7, T11.1).
 *
 * The Phase 10 verification: "the suite's app cases assume they own the
 * machine's APP_DIR. They stop leftovers by path, so any other instance, a gate run
 * or a person's, fails them." The two callers in this repository — the
 * Playwright cases in `test/shell.spec.ts` and the desktop gate in
 * `scripts/desktop-conformance.mjs` — both packaged into `out/` and both looked
 * for a process called `Yam`, so running the suite beside the gate meant
 * each one stopping the other's application mid-case.
 *
 * `YAM_APP_TEST_BUILD=1` (which `node scripts/package-app.mjs --test` sets)
 * gives the suite's build a product name, a bundle identifier and an output
 * directory of its own. Then `pgrep -f <executable>` cannot match the other's,
 * the accessibility bridge's `--process "Yam"` cannot address it, and a
 * person's own app — installed anywhere — is untouched by either.
 *
 * And a data folder of its own (W2U-92): Electron keeps an app's data under
 * the productName of the package.json packed into it, which was "Yam" for both
 * builds — the person's `~/Library/Application Support/yam`. A test build
 * opened from the Dock or Finder, without the suite's `--user-data-dir`, ran
 * there. `packageAfterPrune` packs the test build's manifest as "Yam Test".
 */
const testBuild = process.env["YAM_APP_TEST_BUILD"] === "1";
const productName = testBuild ? TEST_PRODUCT_NAME : "Yam";
/*
 * The packaged folder's and executable's name: the product name, except the
 * test build's on Linux, `yam-test`, which has no space for Chromium to split
 * its sandbox helper's path at (W5-51). By the platform Forge runs on, which is
 * the one it packages for: nothing here passes `--platform`.
 */
const packaged = packagerName(testBuild, process.platform);
const here = dirname(fileURLToPath(import.meta.url));
/**
 * The .deb's Maintainer (W5-1139): dpkg warned "missing 'Maintainer' field"
 * for every installed build. The maker takes it from package.json's author,
 * which Yam has none of; Yam is named by its homepage until the owner gives a
 * contact address.
 */
const DEB_MAINTAINER = "Yam <https://yam.svatah.com>";

/** `app-icon.icns`, `.ico` and `.png` — see `packages/ui/brand/README.md`. */
const appIcon = resolve(here, "..", "..", "packages", "ui", "brand", "app-icon");

/**
 * An environment variable, with the empty string read as unset.
 *
 * GitHub Actions expands a secret the repository does not have to `""`, not to
 * nothing, so `APPLE_SIGNING_IDENTITY: ${{ secrets.APPLE_SIGNING_IDENTITY }}`
 * on a fork sets the variable. Reading presence rather than content would try
 * to sign with an identity called "" and fail the build that was meant to come
 * out unsigned.
 */
function setting(name: string): string | undefined {
  const value = process.env[name];
  return value === undefined || value.trim() === "" ? undefined : value;
}

type MacSignOptions = Exclude<NonNullable<ForgePackagerOptions["osxSign"]>, true>;
type MacNotarizeOptions = NonNullable<ForgePackagerOptions["osxNotarize"]>;
/*
 * The subset of @electron/windows-sign's options both consumers accept. Not the
 * packager's own `WindowsSignOptions`: it and electron-winstaller reach the
 * same package through its ESM and CJS type files, whose `HASHES` enums
 * TypeScript treats as two unrelated types, so neither type is assignable to
 * the other even though the objects are identical.
 */
interface WindowsSignOptions {
  certificateFile: string;
  certificatePassword?: string;
  description: string;
  website: string;
}

/**
 * macOS: Developer ID signing, with the hardened runtime.
 *
 * `APPLE_SIGNING_IDENTITY` is the certificate's common name, "Developer ID
 * Application: <team> (<team id>)", or its SHA-1 hash; either is what `security
 * find-identity -v -p codesigning` prints. `APPLE_KEYCHAIN` is optional and
 * names the keychain it is in, which is how the release workflow's temporary
 * keychain is found without touching the runner's login keychain.
 *
 * @electron/osx-sign walks the whole bundle and signs every binary file it
 * finds, deepest first. That includes `Resources/yam`, the bundled CLI, whose
 * `node_modules` carries prebuilt shared libraries (`bare-fs`, `bare-url`) for
 * several platforms. Notarization rejects a bundle with a single unsigned
 * Mach-O file in it, so nothing is excluded from the walk.
 *
 * Entitlements are per file. The application and its plain helper get
 * `build/entitlements.mac.plist`, which explains each key it has and each it
 * leaves out. The GPU, renderer and plugin helpers keep @electron/osx-sign's
 * defaults, which are Chromium's own per-helper sets; one list for every helper
 * would give each of them the union.
 *
 * `continueOnError: false` because @electron/packager defaults it to `true`:
 * a signing failure is logged as a warning and the build carries on, unsigned,
 * with a successful exit. A release that asked for a signature and did not get
 * one should stop there. The option is real but missing from the published
 * type, hence the widened object.
 */
const macEntitlements = resolve(here, "build", "entitlements.mac.plist");
const appleIdentity = testBuild ? undefined : setting("APPLE_SIGNING_IDENTITY");

/*
 * A local signing identity: one that is not Developer ID, such as a self-signed
 * certificate made on this Mac to keep TCC's grants across builds ("Yam Local
 * Signing"). It has no Team ID, and under the hardened runtime library
 * validation lets a process load only code with its own Team ID or Apple's, so
 * the app died at launch in dyld, refusing its own Electron Framework ("mapping
 * process and mapped file (non-platform) have different Team IDs"; 0.2.2, the
 * macOS guest, 2026-11-26). A local build is signed with the local sets, which
 * are the release's exceptions plus `disable-library-validation`, for the app,
 * its plain helper and the GPU and renderer helpers (the plugin helper's
 * default already has it). A Developer ID build never gets them. Each file
 * says why; docs/project/signing.md has the whole of it.
 */
const macEntitlementsLocal = resolve(here, "build", "entitlements.mac.local.plist");
const macEntitlementsLocalHelper = resolve(here, "build", "entitlements.mac.local-helper.plist");

/*
 * The launch constraint for the app's own Node, `Resources/yam/node` (BN-1,
 * 2026-12-23). Another program running as the person could start that Node so
 * that it answered to macOS for itself, and macOS then answered its Screen
 * Recording requests as Yam: the grant followed the bundle. Signed with this
 * constraint on its responsible process, macOS starts it only when the process
 * responsible for it is signed with Yam's identifier, which Yam.app's own
 * service and broker are and nothing started from outside is (measured in a
 * macOS 27.2.1 guest under "Yam Local Signing": a Terminal window, an ssh
 * shell, a launcher that disclaims responsibility and a launchd job were each
 * killed at launch). A Developer ID build would name its team in the same
 * file; none exists to measure.
 *
 * The cost is that nothing outside Yam.app can start that Node, so the `yam`
 * command and the server Claude Code starts run a second one, which the app
 * carries compressed beside it and unpacks outside the bundle
 * (`scripts/lib/stage-node.mjs`, `packages/service/src/runtime.ts`). The Node
 * is constrained only in an app that carries that second one. The install
 * script signs the same way (`scripts/install-yam-macos.sh`, `sign_app`).
 */
const macNodeLaunchConstraint = resolve(here, "build", "launch-constraint.node.plist");
const APPS_OWN_NODE = /\/Contents\/Resources\/yam\/node$/;

/*
 * The capture helper, `Contents/Helpers/yam-capture` (live view; built by
 * `scripts/build-capture-helper.mjs` from `native/yam-capture`). It is signed
 * with a set of its own, under every identity, and that set is empty: the file
 * says why each of the app's exceptions is left out.
 *
 * And with the app's Node's launch constraint (LV-16): it takes pictures under
 * Yam's Screen Recording, so nothing but Yam may start it. It needs no second
 * copy outside the bundle, since nothing outside Yam has a use for it.
 */
const macEntitlementsCapture = resolve(here, "build", "entitlements.mac.capture.plist");
const CAPTURE_HELPER = "yam-capture";
const CAPTURE_HELPER_IN_APP = /\/Contents\/Helpers\/yam-capture$/;
const stagedCaptureHelper = resolve(here, ".stage", "helpers", CAPTURE_HELPER);

/** The codesign arguments that constrain `filePath`, when it is the app's own Node beside a second one, or the capture helper. */
function launchConstraint(filePath: string): { additionalArguments: string[] } | Record<string, never> {
  if (!CAPTURE_HELPER_IN_APP.test(filePath)) {
    if (!APPS_OWN_NODE.test(filePath)) return {};
    const beside = dirname(filePath);
    if (!existsSync(join(beside, "runtime-node.gz")) || !existsSync(join(beside, "runtime-node.sha256"))) return {};
  }
  return { additionalArguments: ["--launch-constraint-responsible", macNodeLaunchConstraint] };
}

/**
 * Whether an ad-hoc build's Node and capture helper are constrained too. Not yet by default: the
 * owner's decision (2026-12-23) is to constrain ad-hoc builds only once a
 * guest shows that macOS honours the constraint under an ad-hoc signature, so
 * until then it is asked for with `YAM_ADHOC_NODE_CONSTRAINT=1`, which is how
 * that guest's build is made. Never the test build: its suites start its Node
 * from test processes.
 */
export function adHocConstrainsNode(): boolean {
  return !testBuild && setting("YAM_ADHOC_NODE_CONSTRAINT") === "1";
}

const DEVELOPER_ID = /^Developer ID Application: /;

/**
 * Whether `identity` is a Developer ID Application identity: by its common
 * name, or, for a SHA-1 hash, by the name `security find-identity -v -p
 * codesigning` gives that hash (`listing`). A hash it does not list is called
 * Developer ID, so the release's strict set is what an unknown identity gets.
 */
export function developerId(identity: string, listing: () => string): boolean {
  if (!/^[0-9A-Fa-f]{40}$/.test(identity)) return DEVELOPER_ID.test(identity);
  const line = listing()
    .split("\n")
    .find((one) => one.toUpperCase().includes(identity.toUpperCase()));
  const name = line === undefined ? undefined : /"(.*)"/.exec(line)?.[1];
  return name === undefined || DEVELOPER_ID.test(name);
}

function macSigning(identity: string): MacSignOptions {
  const keychain = setting("APPLE_KEYCHAIN");
  const strict = developerId(identity, () => {
    const listed = spawnSync("security", ["find-identity", "-v", "-p", "codesigning", ...(keychain === undefined ? [] : [keychain])], { encoding: "utf8" });
    return listed.stdout ?? "";
  });
  const app = strict ? macEntitlements : macEntitlementsLocal;
  for (const file of strict ? [macEntitlements, macEntitlementsCapture] : [macEntitlementsLocal, macEntitlementsLocalHelper, macEntitlementsCapture]) {
    if (!existsSync(file)) {
      throw new Error(
        `APPLE_SIGNING_IDENTITY is set, but ${file} does not exist. ` +
          "It is what lets V8 run under the hardened runtime; see docs/project/signing.md.",
      );
    }
  }
  if (!existsSync(macNodeLaunchConstraint)) {
    throw new Error(
      `APPLE_SIGNING_IDENTITY is set, but ${macNodeLaunchConstraint} does not exist. ` +
        "It is what keeps another program from starting the Node inside Yam; see docs/project/signing.md.",
    );
  }
  const options: MacSignOptions & { continueOnError: boolean } = {
    identity,
    ...(keychain === undefined ? {} : { keychain }),
    /*
     * @electron/osx-sign checks the identity with `security find-identity -v`,
     * the basic policy, which a self-signed certificate trusted for code
     * signing alone does not pass ("No identity found for signing."). codesign
     * itself still refuses an identity it cannot find.
     */
    ...(strict ? {} : { identityValidation: false }),
    optionsForFile: (filePath: string) =>
      CAPTURE_HELPER_IN_APP.test(filePath)
        ? { hardenedRuntime: true, entitlements: macEntitlementsCapture, ...launchConstraint(filePath) }
        : /\(Plugin\)\.app/.test(filePath) || (strict && /\((GPU|Renderer)\)\.app/.test(filePath))
          ? { hardenedRuntime: true }
          : /\((GPU|Renderer)\)\.app/.test(filePath)
            ? { hardenedRuntime: true, entitlements: macEntitlementsLocalHelper }
            : { hardenedRuntime: true, entitlements: app, ...launchConstraint(filePath) },
    continueOnError: false,
  };
  return options;
}

/**
 * macOS: notarization, in either of the two ways notarytool accepts.
 *
 * An App Store Connect API key (`APPLE_API_KEY`, the path to the `.p8` file,
 * with `APPLE_API_KEY_ID` and `APPLE_API_ISSUER`) is preferred when both are
 * present: it belongs to the team rather than to a person, and it survives that
 * person's password changing. An Apple ID (`APPLE_ID`, an app-specific password
 * in `APPLE_APP_SPECIFIC_PASSWORD`, and `APPLE_TEAM_ID`) is the other.
 *
 * Half a set is an error, not a quiet fallback to "signed but not notarized":
 * that app passes `codesign --verify` on the build machine and is then refused
 * by Gatekeeper on every machine that downloads it.
 */
function macNotarization(): MacNotarizeOptions | undefined {
  const apiKey = { key: setting("APPLE_API_KEY"), id: setting("APPLE_API_KEY_ID"), issuer: setting("APPLE_API_ISSUER") };
  if (apiKey.key !== undefined && apiKey.id !== undefined && apiKey.issuer !== undefined) {
    return { appleApiKey: apiKey.key, appleApiKeyId: apiKey.id, appleApiIssuer: apiKey.issuer };
  }
  const appleId = { id: setting("APPLE_ID"), password: setting("APPLE_APP_SPECIFIC_PASSWORD"), team: setting("APPLE_TEAM_ID") };
  if (appleId.id !== undefined && appleId.password !== undefined && appleId.team !== undefined) {
    return { appleId: appleId.id, appleIdPassword: appleId.password, teamId: appleId.team };
  }
  const partial = [
    "APPLE_API_KEY",
    "APPLE_API_KEY_ID",
    "APPLE_API_ISSUER",
    "APPLE_ID",
    "APPLE_APP_SPECIFIC_PASSWORD",
    "APPLE_TEAM_ID",
  ].filter((name) => setting(name) !== undefined);
  if (partial.length > 0) {
    throw new Error(
      `Notarization credentials are incomplete: only ${partial.join(", ")} set. ` +
        "Set APPLE_API_KEY, APPLE_API_KEY_ID and APPLE_API_ISSUER, or APPLE_ID, " +
        "APPLE_APP_SPECIFIC_PASSWORD and APPLE_TEAM_ID (docs/project/signing.md).",
    );
  }
  return undefined;
}

const osxSign = appleIdentity === undefined ? undefined : macSigning(appleIdentity);
/* Notarizing needs a signature, so without an identity the credentials are not even read. */
const osxNotarize = osxSign === undefined ? undefined : macNotarization();

/**
 * macOS: a build with no identity ends with a valid ad-hoc signature (YB-28).
 *
 * The UAT 2 re-run of 0.2.0: `codesign --verify` on the installed app exited 1,
 * "invalid Info.plist (plist or signature have been modified)", so tccd could
 * not compute its designated requirement and refused every Apple event it sent
 * ("Refusing … kTCCServiceAppleEvents … unable to compute designated
 * requirement"), and the `ax` route's check called that Accessibility denied.
 *
 * Why it was invalid: the only signature an unsigned build had was the one
 * the fuses plugin makes (`resetAdHocDarwinSignature`, arm64 only), and it makes
 * it in `packageAfterCopy`, on `Electron.app`. @electron/packager edits the
 * bundle after that hook: it rewrites `Contents/Info.plist` (the bundle
 * identifier, the names, `ElectronAsarIntegrity`, the URL scheme), replaces the
 * icon, renames the executable and the app, and copies `Resources/yam` and
 * `Resources/yam-mcp` in — and with no `osxSign` it signs nothing afterwards.
 * The seal no longer matched the Info.plist it was bound to.
 *
 * So once the packager is done (`postPackage`, before any maker packs the app),
 * the whole bundle is signed again, ad hoc, deepest first (`--deep`), and
 * verified the way the bug was found. No hardened runtime: an ad-hoc signature
 * has no Team ID, and library validation would then refuse Electron's own
 * framework (docs/project/signing.md). The requirement macOS records is the
 * build's cdhash, so a new build is asked for its permissions again; a
 * Developer ID build keeps them.
 */
export function signAdHoc(app: string, options: { readonly constrainNode?: boolean } = {}): void {
  const before = spawnSync("codesign", ["--verify", "--deep", "--strict", app], { encoding: "utf8" });
  const said = (before.stderr.trim().split("\n")[0] ?? "").replace(`${app}: `, "");
  const why = before.status === 0 ? "" : ` (it did not verify: ${said})`;
  /*
   * The app's own Node first, with its launch constraint (BN-1), when that was
   * asked for and the app carries the second Node. `--deep` does not sign a
   * program under `Resources` again, so the constraint is still on it once the
   * bundle is sealed, and that is checked below rather than assumed.
   */
  const node = join(app, "Contents", "Resources", "yam", "node");
  const constrained = options.constrainNode === true && existsSync(node) && "additionalArguments" in launchConstraint(node);
  /*
   * The capture helper after `--deep`, which signs what is in `Helpers` again
   * and would leave its constraint off; and then the app once more, alone,
   * since its seal covers the helper's signature.
   */
  const helper = join(app, "Contents", "Helpers", CAPTURE_HELPER);
  const locked = options.constrainNode === true && existsSync(helper);
  process.stderr.write(`[forge.config] macOS: signing ${app} ad hoc${why}${constrained ? ", its own Node with a launch constraint" : ""}.\n`);
  for (const args of [
    ...(constrained ? [["--force", "--sign", "-", "--launch-constraint-responsible", macNodeLaunchConstraint, node]] : []),
    ["--force", "--deep", "--sign", "-", app],
    ...(locked ? [["--force", "--sign", "-", "--launch-constraint-responsible", macNodeLaunchConstraint, helper], ["--force", "--sign", "-", app]] : []),
    ["--verify", "--deep", "--strict", app],
  ]) {
    const ran = spawnSync("codesign", args, { encoding: "utf8" });
    if (ran.status !== 0) {
      throw new Error(`codesign ${args.join(" ")} exited ${String(ran.status)}: ${(ran.stderr || String(ran.error ?? "")).trim()}`);
    }
  }
  for (const file of [...(constrained ? [node] : []), ...(locked ? [helper] : [])]) {
    const shown = spawnSync("codesign", ["-d", "--verbose=4", file], { encoding: "utf8" });
    if (!`${shown.stdout}${shown.stderr}`.includes("Responsible Launch Constraints")) {
      throw new Error(`${file} carries no launch constraint after the app was signed: another program could start it.`);
    }
  }
}

/**
 * Windows: Authenticode, from a PFX file.
 *
 * `WINDOWS_CERTIFICATE_FILE` is the path to the `.pfx` and
 * `WINDOWS_CERTIFICATE_PASSWORD` its password. The same options go to two
 * places, because two different programs produce executables: the packager
 * signs what is in the app (`Yam.exe`, its DLLs, any `.node` addon) before
 * Squirrel packs it, and Squirrel signs what it builds around it (`Setup.exe`
 * and the `Update.exe` inside the package). Signing only one leaves the other
 * half to SmartScreen. Both hand the work to @electron/windows-sign, which runs
 * its vendored `signtool` twice per file, SHA-1 then an appended SHA-256
 * signature, each timestamped by `WINDOWS_TIMESTAMP_SERVER`, or by DigiCert when
 * that is unset.
 *
 * A certificate on a hardware token or in a cloud HSM (every new OV and EV
 * certificate since June 2023), and Azure Trusted Signing, do not come as a
 * PFX. @electron/windows-sign takes `signWithParams` or a `hookModulePath` for
 * those; `docs/project/signing.md` says what that would look like. It is not
 * wired here, because nothing here can test it.
 */
const windowsCertificate = testBuild ? undefined : setting("WINDOWS_CERTIFICATE_FILE");
const windowsSign: WindowsSignOptions | undefined =
  windowsCertificate === undefined
    ? undefined
    : {
        certificateFile: windowsCertificate,
        certificatePassword: setting("WINDOWS_CERTIFICATE_PASSWORD"),
        description: productName,
        website: "https://yam.svatah.com",
      };

/*
 * One line, on the platform being built, saying what this build will be. A
 * person reading a release log should not have to infer "unsigned" from the
 * absence of a notarization step. Once per process: Forge can load this file
 * more than once in a `make`.
 */
const said = Symbol.for("yam.forge-config.signing-said");
const globals = globalThis as { [said]?: boolean };
if (globals[said] !== true && (process.platform === "darwin" || process.platform === "win32")) {
  globals[said] = true;
  const line =
    process.platform === "darwin"
      ? testBuild
        ? "macOS: the test build is never signed."
        : osxSign === undefined
          ? "macOS: unsigned build (APPLE_SIGNING_IDENTITY is not set), signed ad hoc once packaged."
          : "identityValidation" in osxSign
            ? "macOS: signed with a local identity (not Developer ID), library validation off: for testing on Macs that trust it, never for release."
            : osxNotarize === undefined
            ? "macOS: signed with Developer ID, NOT notarized (no notarization credentials): Gatekeeper will refuse it."
            : `macOS: signed with Developer ID and notarized (${"appleApiKey" in osxNotarize ? "App Store Connect API key" : "Apple ID"}).`
      : testBuild
        ? "Windows: the test build is never signed."
        : windowsSign === undefined
          ? "Windows: unsigned build (WINDOWS_CERTIFICATE_FILE is not set)."
          : "Windows: signed with the certificate in WINDOWS_CERTIFICATE_FILE.";
  process.stderr.write(`[forge.config] ${line}\n`);
}

const config: ForgeConfig = {
  hooks: {
    // After the Vite plugin has written the packed package.json (its packageAfterCopy), and after pruning.
    packageAfterPrune: async (_forgeConfig, buildPath) => {
      if (!testBuild) return;
      const path = join(buildPath, "package.json");
      writeFileSync(path, `${JSON.stringify(packagedManifest(JSON.parse(readFileSync(path, "utf8")) as { productName: string }, true), null, 2)}\n`);
    },
    // After the packager's last edit to the bundle, and before any maker packs it (YB-28, see `signAdHoc`).
    postPackage: async (_forgeConfig, { platform, outputPaths }) => {
      /*
       * The Linux package's `yam` (N7): the command line, beside the
       * executable, which the .deb links from /usr/bin (MakerDeb's `bin`).
       */
      if (platform === "linux") {
        for (const output of outputPaths) {
          if (!existsSync(output)) continue;
          const script = join(output, LINUX_COMMAND);
          writeFileSync(script, linuxYamCommand(packaged), { mode: 0o755 });
          chmodSync(script, 0o755);
        }
        return;
      }
      if (osxSign !== undefined || (platform !== "darwin" && platform !== "mas")) return;
      for (const output of outputPaths) signAdHoc(join(output, `${packaged}.app`), { constrainNode: adHocConstrainsNode() });
    },
  },
  outDir: testBuild ? "out-test" : "out",
  packagerConfig: {
    name: packaged,
    ...(packaged === productName ? {} : { executableName: packaged }),
    appBundleId: testBuild ? TEST_BUNDLE_ID : "com.svatah.yam",
    /*
     * Yam's approval link, `yam://access/requests/<id>` (PA-18; CA-D08), in
     * Info.plist's URL types, so macOS hands it to the installed app. Not the
     * test build's: two apps claiming one scheme, and the system picks.
     */
    ...(testBuild ? {} : { protocols: [{ name: productName, schemes: ["yam"] }] }),
    /*
     * The app's own icon (TV-A08, TV-20).
     *
     * There was none, so every packaged build shipped Electron's default — the
     * one thing about the product a person sees before they have opened it. The
     * mark is vendored in `packages/ui/brand/`, from the brand repository, so a
     * build here does not depend on a checkout of another one.
     *
     * No extension: the packager appends the one each platform wants, and
     * naming `.icns` here would build on macOS and fail on Windows. Which means
     * every one of them has to exist — with only `app-icon.png` vendored, the
     * macOS and Windows builds found no icon, said nothing, and shipped
     * Electron's after all.
     */
    icon: appIcon,
    // The project directory is the only source of truth (REQ-ADE-2), so there is
    // nothing to sign a manifest of and nothing to bundle but the app.
    asar: true,
    /*
     * The bundled CLI (T8.1, LLD §13.6: "locate the bundled CLI").
     *
     * `scripts/stage-app-cli.mjs` writes it here with `pnpm deploy`, and Forge
     * copies it to `Resources/yam`. Outside the asar on purpose: the app
     * *spawns* the CLI, and a program inside an asar has no path a `spawn` can
     * use. Phase 7 shipped an application with nothing here, which is why a
     * packaged app could not open a project even with a Node to hand (P7-F1).
     *
     * And the MCP server beside it, `Resources/yam-mcp` (D8): `yam mcp` from the
     * bundled CLI looks for it at `../yam-mcp`, so an agent pointed at the app's
     * CLI needs nothing from npm. Staged by the same script.
     */
    /*
     * And on Linux, the app's icon, which a window there carries only when it
     * is given one (W5-1058, `src/main/app-icon.ts`): GNOME drew a generic gear
     * for Yam in its dock. macOS and Windows take theirs from the bundle.
     */
    extraResource: [".stage/yam", ".stage/yam-mcp", ...(process.platform === "linux" ? [`${appIcon}.png`] : [])],
    /*
     * The capture helper, into `Contents/Helpers` (see `macEntitlementsCapture`
     * above). After the packager has renamed the app and copied the resources,
     * and before it signs, so the helper is signed with the bundle and sealed
     * in it as nested code. Not an `extraResource`: those go to `Resources`,
     * and a helper program's place in a bundle is `Helpers`. A macOS build
     * without the staged file stops here; `scripts/package-app.mjs` stages it.
     */
    afterCopyExtraResources: [
      (buildPath, _electronVersion, platform, _arch, done) => {
        if (platform !== "darwin" && platform !== "mas") return done();
        try {
          if (!existsSync(stagedCaptureHelper)) {
            throw new Error(`${stagedCaptureHelper} does not exist. Run \`pnpm --filter @svatah/yam-desktop run stage-capture-helper\` first.`);
          }
          const helpers = join(buildPath, `${packaged}.app`, "Contents", "Helpers");
          mkdirSync(helpers, { recursive: true });
          copyFileSync(stagedCaptureHelper, join(helpers, CAPTURE_HELPER));
          chmodSync(join(helpers, CAPTURE_HELPER), 0o755);
          done();
        } catch (error) {
          done(error as Error);
        }
      },
    ],
    /*
     * Present only when the environment asked for them (see "Signing" above).
     * Spread rather than set to `undefined`, so an unsigned configuration has no
     * signing keys at all and the test can say so without a special case.
     */
    ...(osxSign === undefined ? {} : { osxSign }),
    ...(osxNotarize === undefined ? {} : { osxNotarize }),
    ...(windowsSign === undefined ? {} : { windowsSign }),
    /*
     * The purpose string for the Automation prompt that
     * `com.apple.security.automation.apple-events` makes possible. macOS shows
     * it when Yam first drives System Events, and for an app built against a
     * current SDK it refuses the request outright when the key is missing.
     *
     * Every build, signed or not (YB-28): the unsigned app sends the same Apple
     * events — System Events for an action, `tell application … to quit` — and
     * was left with no sentence for macOS to ask with.
     */
    extendInfo: {
      NSAppleEventsUsageDescription: "Yam drives the applications you ask it to automate through System Events.",
    },
  },
  rebuildConfig: {},

  /*
   * One maker per platform, all three from the same configuration (T3.6:
   * "installers for macOS, Windows, Linux in CI").
   */
  makers: [
    /*
     * The ZIP stays on macOS beside the DMG. It is what an updater downloads:
     * Squirrel.Mac and `update.electronjs.org` take a ZIP of the `.app`, never
     * a disk image, so dropping it would close the door on auto-update.
     */
    new MakerZIP({}, ["darwin", "linux", "win32"]),
    /*
     * The disk image a person on a Mac expects: open it, drag Yam to
     * Applications. Unsigned it is still the right shape — the Gatekeeper
     * warning is about the app inside, and a ZIP gets the same one.
     *
     * No `name`, so Forge names the file `Yam-<version>-<arch>.dmg`, and the
     * arm64 and Intel images of one release cannot overwrite each other when
     * they are attached to it. `title` is the mounted volume's name. ULFO is
     * LZFSE, which macOS has read since 10.11 — this app needs 13 — and is
     * both smaller and faster to open than the default zlib image.
     *
     * With an identity the image is signed too, so the file a person downloads
     * says who made it before it is opened; the app inside is the part that is
     * notarized and stapled (docs/project/signing.md).
     */
    new MakerDMG(
      {
        title: productName,
        icon: `${appIcon}.icns`,
        format: "ULFO",
        overwrite: true,
        ...(appleIdentity === undefined
          ? {}
          : { additionalDMGOptions: { "code-sign": { "signing-identity": appleIdentity } } }),
      },
      ["darwin"],
    ),
    /*
     * The installers carry the mark too; each maker's default is Electron's.
     * `authors` because Squirrel's package is a NuGet package, which will not
     * build without one — "Authors is required." — and the default is the
     * `author` in package.json, which no package here has.
     */
    new MakerSquirrel(
      {
        name: testBuild ? "yam_test" : "yam",
        authors: "Svatah Labs",
        setupIcon: `${appIcon}.ico`,
        // The installer's own executables; the app's were signed by the packager.
        ...(windowsSign === undefined ? {} : { windowsSign }),
      },
      ["win32"],
    ),
    /*
     * `bin` is the executable's name inside the packaged app, which the
     * packager wrote as `packaged` above. Unset, the Debian maker assumes the
     * npm name, `@svatah/yam-desktop`, and `make` on Linux failed looking for
     * `out/Yam-linux-x64/@svatah/yam-desktop`. The test build's is `yam-test`
     * (W5-51); its product name, what the menu entry says, stays "Yam Test".
     */
    new MakerDeb(
      {
        options: {
          name: linuxPackageName(testBuild),
          productName,
          /*
           * /usr/bin/yam is the command line (N7, Yam 0.2.5): the script
           * `postPackage` writes beside the executable, which opens the app
           * only when run alone on a desktop. It was the app itself, so `yam
           * ui` brought the window to the front and exited.
           */
          bin: LINUX_COMMAND,
          maintainer: DEB_MAINTAINER,
          icon: `${appIcon}.png`,
          /*
           * The maker's own entry, with the window's class added (W5-1058):
           * without `StartupWMClass` GNOME could not match Yam's windows to the
           * entry, and drew a gear. The class is the package's name, "yam-test"
           * or "yam" (W5-1074): Electron's slug of the product name, not the
           * product name itself (build/packaged-name.ts `linuxWindowClass`).
           */
          desktopTemplate: resolve(here, "build", "linux.desktop.ejs"),
          /*
           * The entry's Exec names the app itself (N7): /usr/bin/yam is the
           * command line now. Not one of the maker's own options; the
           * installer hands every option to the template.
           */
          ...({ appExecutable: packaged } as object),
          // The same link on Linux (CA-D08): the desktop entry handles the scheme.
          ...(testBuild ? {} : { mimeType: ["x-scheme-handler/yam"] }),
        },
      },
      ["linux"],
    ),
  ],

  plugins: [
    new VitePlugin({
      build: [
        { entry: "src/main/index.ts", config: "vite.main.config.ts", target: "main" },
        { entry: "src/preload/index.ts", config: "vite.preload.config.ts", target: "preload" },
      ],
      renderer: [{ name: "main_window", config: "vite.renderer.config.ts" }],
    }),
    new FusesPlugin({
      version: FuseVersion.V1,
      // The packaged binary must not be re-runnable as plain Node.
      [FuseV1Options.RunAsNode]: false,
      [FuseV1Options.EnableCookieEncryption]: true,
      [FuseV1Options.EnableNodeOptionsEnvironmentVariable]: false,
      [FuseV1Options.EnableNodeCliInspectArguments]: false,
      [FuseV1Options.EnableEmbeddedAsarIntegrityValidation]: true,
      [FuseV1Options.OnlyLoadAppFromAsar]: true,
    }),
  ],
};

export default config;
