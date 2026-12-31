/**
 * `scripts/install-yam-macos.sh`, the release asset that installs Yam on a Mac
 * signed by the person's own identity (docs/spec/computer-control/release-0.2.9.md).
 *
 * The parts that need a Mac and a person (the keychain, macOS's password
 * prompt, codesign, /Applications) are proved in a guest. What is checked here
 * is everything that decides what those parts are given: which zip, whether it
 * matches, which entitlements each file gets, the order it is signed in, where
 * the old copy goes, and that `curl … | bash` cannot run half a script or read
 * the person's answers from the pipe.
 *
 * The script is sourced with `YAM_INSTALL_SOURCE_ONLY=1`, which defines its
 * functions and runs nothing, and each case calls one of them in `bash`.
 */
import { describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { fromRoot } from "../src/repo.js";

const SCRIPT = fromRoot("scripts", "install-yam-macos.sh");
const source = readFileSync(SCRIPT, "utf8");

/** Runs `body` in bash with the script's functions defined. */
function bash(body: string, env: Record<string, string> = {}): { status: number | null; stdout: string; stderr: string } {
  const ran = spawnSync("bash", ["-c", `YAM_INSTALL_SOURCE_ONLY=1 . "$0"; ${body}`, SCRIPT], {
    encoding: "utf8",
    env: { PATH: process.env["PATH"] ?? "/usr/bin:/bin", HOME: process.env["HOME"] ?? "/tmp", LC_ALL: "C", ...env },
  });
  return { status: ran.status, stdout: ran.stdout, stderr: ran.stderr };
}

const out = (body: string, env?: Record<string, string>): string => {
  const ran = bash(body, env);
  expect(ran.stderr).toBe("");
  expect(ran.status).toBe(0);
  return ran.stdout.trim();
};

const HASH_A = "a".repeat(64);
const HASH_B = "b".repeat(64);
const HASH_C = "c".repeat(64);

describe("the script as `curl … | bash` runs it", () => {
  it("parses", () => {
    expect(spawnSync("bash", ["-n", SCRIPT]).status).toBe(0);
  });

  it("does nothing until its last line: every command is in a function, and the last line runs main", () => {
    const lines = source.split("\n");
    const last = lines.filter((line) => line.trim() !== "").at(-1);
    expect(last).toBe('if [ "${YAM_INSTALL_SOURCE_ONLY:-}" != "1" ]; then main "$@"; fi');

    // What is at the top level, outside functions and heredocs.
    let depth = 0;
    let heredoc: string | undefined;
    const topLevel: string[] = [];
    for (const line of lines.slice(0, -2)) {
      if (heredoc !== undefined) {
        if (line.trim() === heredoc) heredoc = undefined;
        continue;
      }
      const opens = /<<-?'?([A-Z]+)'?/.exec(line);
      if (depth === 0 && line.trim() !== "" && !line.startsWith("#")) topLevel.push(line);
      if (/^[a-z_]+\(\) \{/.test(line)) depth += 1;
      else if (line === "}") depth -= 1;
      if (opens) heredoc = opens[1];
    }
    for (const line of topLevel) {
      expect(line, `runs at the top level: ${line}`).toMatch(/^([A-Z_]+="[^"$`]*"|[a-z_]+\(\) \{.*|\})$/);
    }
  });

  it("asks only through /dev/tty, never the pipe the script arrives on", () => {
    const reads = source.split("\n").filter((line) => /(^|\s)read -r /.test(line) && !line.trim().startsWith("#"));
    const ttyReads = reads.filter((line) => !line.includes("IFS= read -r path"));
    expect(ttyReads.length).toBeGreaterThan(0);
    for (const line of ttyReads) expect(line, line).toContain("</dev/tty");
    // The one other read is of a file the script wrote.
    expect(source).toContain('done <"$YAM_WORK/signing-order"');
  });

  it("gives the tools it runs no standard input to read the rest of the script from", () => {
    for (const tool of ["security find-identity", "security import", "security add-trusted-cert", "codesign --force", "/usr/bin/openssl req"]) {
      const lines = source.split("\n").filter((one) => one.includes(tool) && !one.trim().startsWith("#"));
      expect(lines.length, tool).toBeGreaterThan(0);
      for (const line of lines) {
        const statement = source.slice(source.indexOf(line)).split(/\n(?!\s+-)/)[0]!;
        expect(statement, tool).toContain("</dev/null");
      }
    }
  });

  it("uses macOS's own openssl, not one a person installed", () => {
    expect(source).not.toMatch(/(^|\s)openssl\s/m);
  });
});

describe("this Mac's architecture", () => {
  it("is arm64 on Apple silicon, also in a Terminal under Rosetta, and x64 on Intel", () => {
    expect(out("yam_arch arm64 0")).toBe("arm64");
    expect(out("yam_arch x86_64 1")).toBe("arm64");
    expect(out("yam_arch x86_64 0")).toBe("x64");
    expect(out("yam_arch x86_64")).toBe("x64");
  });

  it("has no build for anything else", () => {
    expect(bash("yam_arch i386 0").status).toBe(1);
  });
});

describe("where the release's files are", () => {
  it("is the latest release unless told otherwise", () => {
    expect(out("release_base")).toBe("https://github.com/SvatahLabs/Yam/releases/latest/download");
  });

  it("is a tagged release for YAM_VERSION, with or without its v", () => {
    expect(out("release_base", { YAM_VERSION: "0.2.9" })).toBe("https://github.com/SvatahLabs/Yam/releases/download/v0.2.9");
    expect(out("release_base", { YAM_VERSION: "v0.2.9" })).toBe("https://github.com/SvatahLabs/Yam/releases/download/v0.2.9");
  });

  it("is YAM_RELEASE_URL when it is set, whatever the version", () => {
    expect(out("release_base", { YAM_RELEASE_URL: "http://127.0.0.1:8000/0.2.9/", YAM_VERSION: "0.2.8" })).toBe(
      "http://127.0.0.1:8000/0.2.9",
    );
  });
});

describe("SHA256SUMS", () => {
  const dir = mkdtempSync(join(tmpdir(), "yam-sums-"));
  const sums = (name: string, text: string): string => {
    const file = join(dir, name);
    writeFileSync(file, text);
    return file;
  };
  const release = sums(
    "release",
    [
      `${HASH_A}  Yam-darwin-arm64-0.2.9.zip`,
      `${HASH_B}  Yam-darwin-x64-0.2.9.zip`,
      `${HASH_C}  yam_0.2.9_amd64.deb`,
      `${"d".repeat(64)}  install-yam-macos.sh`,
      "",
    ].join("\n"),
  );

  it("names the arch's zip among the other files", () => {
    expect(out(`zip_line "${release}" arm64`)).toBe(`${HASH_A} Yam-darwin-arm64-0.2.9.zip`);
    expect(out(`zip_line "${release}" x64`)).toBe(`${HASH_B} Yam-darwin-x64-0.2.9.zip`);
  });

  it("reads shasum's binary marker, Windows line ends and upper-case hashes", () => {
    const odd = sums("odd", `${HASH_A.toUpperCase()} *Yam-darwin-arm64-0.2.9.zip\r\n`);
    expect(out(`zip_line "${odd}" arm64`)).toBe(`${HASH_A} Yam-darwin-arm64-0.2.9.zip`);
  });

  it("refuses none, and refuses two, rather than pick one", () => {
    const none = bash(`zip_line "${sums("none", `${HASH_C}  yam_0.2.9_amd64.deb\n`)}" arm64`);
    expect(none.status).toBe(1);
    expect(none.stderr).toContain("names 0 Yam zips for arm64");
    const two = bash(
      `zip_line "${sums("two", `${HASH_A}  Yam-darwin-arm64-0.2.9.zip\n${HASH_B}  Yam-darwin-arm64-0.2.10.zip\n`)}" arm64`,
    );
    expect(two.status).toBe(1);
    expect(two.stderr).toContain("names 2 Yam zips for arm64");
  });

  it("does not take a name with a path or a different product for the zip", () => {
    const tricky = sums("tricky", `${HASH_A}  ../Yam-darwin-arm64-0.2.9.zip\n${HASH_B}  Yam-darwin-arm64-0.2.9.zip.sig\n`);
    expect(bash(`zip_line "${tricky}" arm64`).status).toBe(1);
  });

  it("reads the version and the arch from a zip's name", () => {
    expect(out("zip_version /x/Yam-darwin-arm64-0.2.9.zip")).toBe("0.2.9");
    expect(out("zip_arch /x/Yam-darwin-x64-0.2.10.zip")).toBe("x64");
  });

  describe("a zip given on the command line", () => {
    const zipDir = mkdtempSync(join(tmpdir(), "yam-zip-"));
    const zip = join(zipDir, "Yam-darwin-arm64-0.2.9.zip");
    writeFileSync(zip, "not really a zip");
    const sha = createHash("sha256").update("not really a zip").digest("hex");
    const check = (sumsText: string, arch = "arm64") => {
      writeFileSync(join(zipDir, "SHA256SUMS"), sumsText);
      const work = mkdtempSync(join(tmpdir(), "yam-work-"));
      try {
        return bash(`YAM_WORK="${work}"; get_checked_zip "${zip}" ${arch}; echo "ZIP=$ZIP VERSION=$VERSION"`);
      } finally {
        rmSync(work, { recursive: true, force: true });
      }
    };

    // The match runs macOS's `shasum` on the zip at its own path; the Windows runner's Git Bash, given a D:\ path, does not match it (CI run 48275306992).
    it.skipIf(process.platform === "win32")("is checked against the SHA256SUMS beside it, and used when it matches", () => {
      const ran = check(`${sha}  Yam-darwin-arm64-0.2.9.zip\n`);
      expect(ran.status).toBe(0);
      expect(ran.stdout).toContain(`matches SHA256SUMS (${sha})`);
      expect(ran.stdout).toContain(`ZIP=${zip} VERSION=0.2.9`);
    });

    it("stops when it does not match, before anything is unpacked or signed", () => {
      const ran = check(`${HASH_A}  Yam-darwin-arm64-0.2.9.zip\n`);
      expect(ran.status).toBe(1);
      expect(ran.stderr).toContain("does not match the release's checksum");
      expect(ran.stderr).toContain("nothing was changed");
      expect(ran.stdout).not.toContain("ZIP=");
    });

    it("stops when it is the other arch's zip", () => {
      const ran = check(`${sha}  Yam-darwin-arm64-0.2.9.zip\n`, "x64");
      expect(ran.status).toBe(1);
      expect(ran.stderr).toContain("is for arm64, and this Mac is x64");
    });
  });
});

describe("signing, as Forge signs a build with a local identity", () => {
  it("gives the plugin helper its default, the GPU and renderer helpers the helper set, and everything else the app's (the app's own Node too, as a kind of its own: BN-1)", () => {
    const kinds = out(
      [
        "/Contents/Frameworks/Yam Helper (Plugin).app",
        "/Contents/Frameworks/Yam Helper (Plugin).app/Contents/MacOS/Yam Helper (Plugin)",
        "/Contents/Frameworks/Yam Helper (GPU).app",
        "/Contents/Frameworks/Yam Helper (Renderer).app/Contents/MacOS/Yam Helper (Renderer)",
        "/Contents/Frameworks/Yam Helper.app",
        "/Contents/Frameworks/Electron Framework.framework",
        "/Contents/Resources/yam/node",
        "/Contents/MacOS/Yam",
        "",
      ]
        .map((path) => `entitlements_kind "${path}"`)
        .join("; "),
    ).split("\n");
    expect(kinds).toEqual(["plugin", "plugin", "helper", "helper", "app", "app", "node", "app", "app"]);
  });

  it("gives the capture helper a set of its own, and only the file at the helper's own place", () => {
    const kinds = out(
      ["/Contents/Helpers/yam-capture", "/Contents/Resources/yam/yam-capture", "/Contents/Helpers/yam-capture-other", "/Contents/Helpers/other"]
        .map((path) => `entitlements_kind "${path}"`)
        .join("; "),
    ).split("\n");
    expect(kinds).toEqual(["capture", "app", "app", "app"]);
  });

  it("gives the capture helper no entitlement at all, as the repository's own file does", () => {
    const repository = readFileSync(fromRoot("apps/desktop/build/entitlements.mac.capture.plist"), "utf8").replace(/<!--[\s\S]*?-->/g, "");
    expect(keys(repository)).toEqual([]);
    expect(keys(out("plist_for capture"))).toEqual([]);
    expect(out("plist_for capture")).toContain("<dict/>");
  });

  it("signs deeper paths first, so nested code is signed before what holds it", () => {
    const sorted = out(
      `printf '%s\\n' "/A/Contents/MacOS/Yam" "/A/Contents/Frameworks/E.framework" "/A/Contents/Frameworks/E.framework/Versions/A/Libraries/x.dylib" "/A/Contents/Frameworks/H.app" "/A/Contents/Frameworks/H.app/Contents/MacOS/H" | by_depth`,
    ).split("\n");
    expect(sorted).toEqual([
      "/A/Contents/Frameworks/E.framework/Versions/A/Libraries/x.dylib",
      "/A/Contents/Frameworks/H.app/Contents/MacOS/H",
      "/A/Contents/Frameworks/E.framework",
      "/A/Contents/Frameworks/H.app",
      "/A/Contents/MacOS/Yam",
    ]);
  });

  it.runIf(process.platform === "darwin")("signs a file built for two architectures once, not once more for each architecture `file` lists", () => {
    const dir = mkdtempSync(join(tmpdir(), "yam-install-universal-"));
    try {
      const app = join(dir, "Yam.app");
      // /usr/bin/true is a universal file on every Mac, which is what the capture helper is.
      const order = out(
        `mkdir -p "${app}/Contents/Helpers" "${app}/Contents/MacOS" && cp /usr/bin/true "${app}/Contents/Helpers/yam-capture" && cp /usr/bin/true "${app}/Contents/MacOS/Yam" && signing_order "${app}"`,
      ).split("\n");
      expect(order).toEqual([`${app}/Contents/Helpers/yam-capture`, `${app}/Contents/MacOS/Yam`, app]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  /** The keys of a plist, in order. */
  const keys = (plist: string): string[] => [...plist.matchAll(/<key>([^<]+)<\/key>/g)].map((match) => match[1]!).sort();

  it("carries the repository's local entitlements, key for key", () => {
    expect(keys(out("plist_for app"))).toEqual(keys(readFileSync(fromRoot("apps/desktop/build/entitlements.mac.local.plist"), "utf8")));
    expect(keys(out("plist_for helper"))).toEqual(
      keys(readFileSync(fromRoot("apps/desktop/build/entitlements.mac.local-helper.plist"), "utf8")),
    );
  });

  it("carries @electron/osx-sign's plugin default, which Forge leaves the plugin helper", () => {
    const store = fromRoot("node_modules", ".pnpm");
    const versions = readdirSync(store).filter((name) => name.startsWith("@electron+osx-sign@"));
    expect(versions.length).toBeGreaterThan(0);
    for (const version of versions) {
      const plugin = join(store, version, "node_modules", "@electron", "osx-sign", "entitlements", "default.darwin.plugin.plist");
      expect(keys(out("plist_for plugin")), version).toEqual(keys(readFileSync(plugin, "utf8")));
    }
  });

  it("finds the one valid identity by its exact name, and no other", () => {
    const listing = [
      '  1) 98815C3FF776656DBD231D22BBE658C4739F5908 "Yam Local Signing"',
      '  2) 1111111111111111111111111111111111111111 "Yam Local Signing 2"',
      '  3) 2222222222222222222222222222222222222222 "Developer ID Application: Someone (TEAM)"',
      "     3 valid identities found",
      "",
    ].join("\n");
    expect(out(`printf '%s' '${listing}' | identities_named "Yam Local Signing"`)).toBe("98815C3FF776656DBD231D22BBE658C4739F5908");
    expect(out(`printf '%s' '     0 valid identities found' | identities_named "Yam Local Signing"`)).toBe("");
  });

  it("signs with the hardened runtime and the person's identity, verifies, and checks the requirement names the certificate", () => {
    expect(source).toMatch(/codesign --force --sign "\$identity" --options runtime --timestamp=none/);
    expect(source).toContain("codesign --verify --deep --strict");
    // trusted for code signing only, codesign names the leaf; also trusted as an X.509 anchor, the root
    expect(source).toContain('*"certificate leaf = H\\"$hash\\""* | *"certificate root = H\\"$hash\\""*)');
  });

  it("accepts the requirement codesign writes for the person's certificate, as leaf or root, and nothing else", () => {
    // codesign names the certificate as the leaf when it is trusted for code signing only (as the script trusts it;
    // seen in uat-029's guest) and as the root when it is also trusted as an X.509 anchor (this repo's local identity).
    const identity = "8D144B6F9D8B12C65DA382D2CA388AD34B86A61A";
    const check = (form: string, hash: string) => {
      const work = mkdtempSync(join(tmpdir(), "yam-verify-"));
      try {
        return bash(
          `YAM_WORK="${work}"; codesign() { case "$1" in --verify) return 0;; -d) ` +
            `echo 'designated => identifier "com.svatah.yam" and ${form} = H"${hash}"';; esac; }; ` +
            `verify_app /nowhere/Yam.app ${identity}`,
        );
      } finally {
        rmSync(work, { recursive: true, force: true });
      }
    };
    expect(check("certificate leaf", identity.toLowerCase()).status).toBe(0);
    expect(check("certificate root", identity.toLowerCase()).status).toBe(0);
    const other = check("certificate leaf", "98815c3ff776656dbd231d22bbe658c4739f5908");
    expect(other.status).not.toBe(0);
    expect(other.stderr).toContain("does not name");
  });

  it("says to run it in Terminal on the Mac when codesign cannot use the key there (errSecInternalComponent, uat-031)", () => {
    // Over ssh, macOS refused codesign the key with errSecInternalComponent and asked nothing; the same command in a
    // Terminal window on the Mac signed and installed. The message used to say to choose Always Allow, which nothing asked.
    const sign = (error: string) => {
      const work = mkdtempSync(join(tmpdir(), "yam-sign-"));
      try {
        return bash(
          `YAM_WORK="${work}"; VERSION=0.2.11; signing_order() { printf '%s\\n' "$1/Contents/MacOS/Yam"; }; ` +
            `codesign() { echo '/nowhere/Yam.app/Contents/MacOS/Yam: ${error}' >&2; return 1; }; ` +
            `sign_app /nowhere/Yam.app 7923EF6F18FC92420AC74814675D4678853FD4C0`,
        );
      } finally {
        rmSync(work, { recursive: true, force: true });
      }
    };
    const noWindow = sign("errSecInternalComponent");
    expect(noWindow.status).not.toBe(0);
    expect(noWindow.stderr).toContain('codesign could not use the key of "Yam Local Signing" (errSecInternalComponent)');
    expect(noWindow.stderr).toContain("run it in Terminal on the Mac itself");
    expect(noWindow.stderr).not.toContain("choose Always Allow");
    const denied = sign("The user canceled the operation.");
    expect(denied.status).not.toBe(0);
    // the key's keychain is unlocked by its passphrase, in Terminal: no dialog offers Always Allow any more (BN-2)
    expect(denied.stderr).toContain("If macOS asked for a password and it was not given, run this again.");
    expect(denied.stderr).not.toContain("Always Allow");
  });

  it("makes the identity's key unexportable, lets codesign use it, and trusts it for code signing only", () => {
    expect(source).toMatch(/security import "\$dir\/identity\.p12" -k "\$KEYCHAIN" -f pkcs12 -P "\$pass" -x -T \/usr\/bin\/codesign/);
    expect(source).toContain('security add-trusted-cert -p codeSign -k "$KEYCHAIN"');
    expect(source).toContain("extendedKeyUsage = critical, codeSigning");
  });
});

describe("the copy that was there", () => {
  it("goes to the Trash under its version, and the next free name when that is taken", () => {
    const trash = mkdtempSync(join(tmpdir(), "yam-trash-"));
    expect(out(`aside_name "${trash}" 0.2.8`)).toBe("Yam 0.2.8.app");
    writeFileSync(join(trash, "Yam 0.2.8.app"), "");
    expect(out(`aside_name "${trash}" 0.2.8`)).toBe("Yam 0.2.8 2.app");
    writeFileSync(join(trash, "Yam 0.2.8 2.app"), "");
    expect(out(`aside_name "${trash}" 0.2.8`)).toBe("Yam 0.2.8 3.app");
    rmSync(trash, { recursive: true, force: true });
  });
});

/**
 * BN-1 (2026-12-23). The Node inside the app the script installs starts only
 * for Yam.app, so after an update the `yam` command and Claude Code's server,
 * which an earlier Yam set to run that Node, would be killed at start. The
 * script unpacks the second Node the app carries, checks it, and runs
 * `yam setup refresh` on it, which moves both across. It runs in a Terminal
 * window, where that Node runs. Each case has a home folder of its own.
 */
describe("after the install: the Node for a terminal and for agents, and yam setup refresh (BN-1)", () => {
  /** A stand-in for Node: it writes its arguments to a file beside the home folder, and exits as told. */
  const stand = (status = 0): Buffer => Buffer.from(`#!/bin/sh\nprintf '%s\\n' "$@" >"$HOME/ran"\nexit ${String(status)}\n`);

  function world(options: { archive?: boolean; sum?: string; node?: Buffer } = {}): { app: string; home: string; second: string; node: Buffer } {
    const root = mkdtempSync(join(tmpdir(), "yam-refresh-"));
    const app = join(root, "Applications", "Yam.app");
    const yam = join(app, "Contents", "Resources", "yam");
    const home = join(root, "home");
    mkdirSync(join(yam, "dist"), { recursive: true });
    mkdirSync(home);
    writeFileSync(join(yam, "dist", "bin.js"), "");
    const node = options.node ?? stand();
    if (options.archive !== false) {
      writeFileSync(join(yam, "runtime-node.gz"), gzipSync(node));
      writeFileSync(join(yam, "runtime-node.sha256"), `${options.sum ?? createHash("sha256").update(node).digest("hex")}  node\n`);
    }
    return { app, home, second: join(home, "Library", "Application Support", "Yam", "runtime", "node"), node };
  }

  /*
   * The three cases that need the unpacking to succeed run where the script's own tools are: macOS, and Linux,
   * which has the same `shasum`. The Windows runner's Git Bash has no `shasum` ("shasum: command not found",
   * CI run 51900158541), keeps no owner-only mode, and is handed D:\ paths, so there the unpacking fails before
   * it is tested. The cases about a failed unpacking still run on Windows, where they hold for that reason and
   * prove less.
   */
  const UNPACKS = process.platform !== "win32";

  it.runIf(UNPACKS)("unpacks the second Node the app carries, for its owner only, and checks it against the app's checksum", () => {
    const at = world();
    const ran = bash(`unpack_outside_node "${at.app}"`, { HOME: at.home });
    expect(ran.stderr).toBe("");
    expect(ran.status).toBe(0);
    expect(ran.stdout.trim()).toBe(at.second);
    expect(readFileSync(at.second).equals(at.node)).toBe(true);
    expect(statSync(at.second).mode & 0o777).toBe(0o700);
    expect(statSync(join(at.second, "..")).mode & 0o777).toBe(0o700);
    expect(readdirSync(join(at.second, ".."))).toEqual(["node"]);
  });

  it.runIf(UNPACKS)("leaves the second Node alone when it is already the one the app carries, and puts it back when it is not", () => {
    const at = world();
    bash(`unpack_outside_node "${at.app}"`, { HOME: at.home });
    const before = statSync(at.second).ino;
    expect(bash(`unpack_outside_node "${at.app}"`, { HOME: at.home }).status).toBe(0);
    expect(statSync(at.second).ino).toBe(before);
    writeFileSync(at.second, "another program's file");
    expect(bash(`unpack_outside_node "${at.app}"`, { HOME: at.home }).status).toBe(0);
    expect(readFileSync(at.second).equals(at.node)).toBe(true);
  });

  it("puts nothing in place when the compressed copy does not match its checksum", () => {
    const at = world({ sum: "0".repeat(64) });
    const ran = bash(`unpack_outside_node "${at.app}"`, { HOME: at.home });
    expect(ran.status).not.toBe(0);
    expect(existsSync(at.second)).toBe(false);
    expect(readdirSync(join(at.second, ".."))).toEqual([]);
  });

  it.runIf(UNPACKS)("runs yam setup refresh on the second Node, with this app's CLI", () => {
    const at = world();
    const ran = bash(`refresh_setup "${at.app}"`, { HOME: at.home });
    expect(ran.status).toBe(0);
    expect(readFileSync(join(at.home, "ran"), "utf8").trim().split("\n")).toEqual([join(at.app, "Contents", "Resources", "yam", "dist", "bin.js"), "setup", "refresh"]);
  });

  it("does not fail the install when the refresh fails: it says to open Yam once", () => {
    const at = world({ node: stand(1) });
    const ran = bash(`refresh_setup "${at.app}"`, { HOME: at.home });
    expect(ran.status).toBe(0);
    expect(ran.stdout).toContain("Open Yam once");
    const broken = world({ sum: "0".repeat(64) });
    const second = bash(`refresh_setup "${broken.app}"`, { HOME: broken.home });
    expect(second.status).toBe(0);
    expect(second.stdout).toContain("Open Yam once");
    expect(existsSync(join(broken.home, "ran"))).toBe(false);
  });

  it("does nothing for a release that carries no second Node (0.2.14 and earlier)", () => {
    const at = world({ archive: false });
    const ran = bash(`refresh_setup "${at.app}"`, { HOME: at.home });
    expect(ran.status).toBe(0);
    expect(ran.stdout).toBe("");
    expect(existsSync(join(at.home, "Library"))).toBe(false);
  });

  it("is the last thing main does to the installed app, and gunzip is among the tools it checks for", () => {
    const main = source.slice(source.indexOf("\nmain() {"));
    expect(main.indexOf('refresh_setup "$INSTALLED"')).toBeGreaterThan(main.indexOf('install_app "$APP"'));
    expect(source).toMatch(/for tool in [^;]*\bgunzip\b/);
  });
});

/**
 * BN-1 (2026-12-23): the launch constraint on the app's own Node.
 *
 * Another program running as the person could start `Resources/yam/node` so
 * that it answered to macOS for itself, and macOS then answered its Screen
 * Recording requests as Yam. Signed with a launch constraint on its
 * responsible process, macOS starts that Node only when the process
 * responsible for it is signed as `com.svatah.yam`: measured in a macOS 27.2.1
 * guest, every start from outside was killed and Yam's own service and broker
 * ran. The script signs every file itself, so it is the script that has to put
 * the constraint on, on that one file, and say when it could not.
 */
describe("signing the app's own Node with a launch constraint (BN-1)", () => {
  const NODE = "/Contents/Resources/yam/node";

  it("is a kind of its own for the Node, and for nothing else in the app", () => {
    const kinds = out(
      [
        NODE,
        "/Contents/Resources/yam/node_modules/some-addon/build/Release/addon.node",
        "/Contents/Resources/yam/node-LICENSE",
        "/Contents/Resources/yam/runtime-node.gz",
        "/Contents/Resources/yam-mcp/node",
        "/Contents/Resources/yam/node/inside",
        "/Contents/MacOS/Yam",
        "/Contents/Frameworks/Yam Helper (Renderer).app/Contents/MacOS/Yam Helper (Renderer)",
      ]
        .map((path) => `entitlements_kind "${path}"`)
        .join("; "),
    ).split("\n");
    expect(kinds).toEqual(["node", "app", "app", "app", "app", "app", "app", "helper"]);
  });

  it("carries the repository's constraint, byte for byte: the responsible process is signed as com.svatah.yam", () => {
    const written = out("plist_for constraint");
    expect(written).toBe(readFileSync(fromRoot("apps/desktop/build/launch-constraint.node.plist"), "utf8").trim());
    expect([...written.matchAll(/<key>([^<]+)<\/key>\s*<string>([^<]+)<\/string>/g)].map((one) => [one[1], one[2]])).toEqual([["signing-identifier", "com.svatah.yam"]]);
  });

  /** Runs sign_app over `paths` with a codesign that records its arguments, on a macOS of `major`. */
  function signed(paths: readonly string[], major: string, carriesSecondNode = true): { status: number | null; stdout: string; calls: string[][] } {
    const work = mkdtempSync(join(tmpdir(), "yam-constraint-"));
    try {
      const ran = bash(
        `YAM_WORK="${work}"; VERSION=0.2.15; ` +
          `signing_order() { printf '%s\\n' ${paths.map((one) => `"$1${one}"`).join(" ")}; }; ` +
          `macos_major() { echo ${major}; }; has_outside_node() { return ${carriesSecondNode ? "0" : "1"}; }; ` +
          `codesign() { printf '%s\\037' "$@" >>"${work}/calls"; printf '\\n' >>"${work}/calls"; }; ` +
          `sign_app /nowhere/Yam.app 7923EF6F18FC92420AC74814675D4678853FD4C0`,
      );
      const calls = existsSync(join(work, "calls"))
        ? readFileSync(join(work, "calls"), "utf8").trim().split("\n").map((line) => line.split("\u001f").filter((word) => word !== ""))
        : [];
      return { status: ran.status, stdout: ran.stdout, calls };
    } finally {
      rmSync(work, { recursive: true, force: true });
    }
  }
  const PATHS = [NODE, "/Contents/Resources/yam/node_modules/x/addon.node", "/Contents/Frameworks/Yam Helper (GPU).app", "/Contents/MacOS/Yam"];

  it("puts the constraint on the Node, with the app's entitlements, and on no other file", () => {
    const { status, calls } = signed(PATHS, "27");
    expect(status).toBe(0);
    expect(calls.map((one) => one.at(-1))).toEqual(PATHS.map((one) => `/nowhere/Yam.app${one}`));
    const constrained = calls.filter((one) => one.includes("--launch-constraint-responsible"));
    expect(constrained.map((one) => one.at(-1))).toEqual([`/nowhere/Yam.app${NODE}`]);
    const node = constrained[0]!;
    expect(node[node.indexOf("--launch-constraint-responsible") + 1]).toMatch(/\/launch-constraint\.plist$/);
    expect(node[node.indexOf("--entitlements") + 1]).toMatch(/\/entitlements\.app\.plist$/);
    expect(node.slice(0, 6)).toEqual(["--force", "--sign", "7923EF6F18FC92420AC74814675D4678853FD4C0", "--options", "runtime", "--timestamp=none"]);
  });

  it("signs the capture helper with its own set, the hardened runtime and the Node's constraint (LV-16)", () => {
    const helper = "/Contents/Helpers/yam-capture";
    const { status, calls } = signed([helper, ...PATHS], "27");
    expect(status).toBe(0);
    const call = calls.find((one) => one.at(-1) === `/nowhere/Yam.app${helper}`)!;
    expect(call[call.indexOf("--entitlements") + 1]).toMatch(/\/entitlements\.capture\.plist$/);
    expect(call.slice(0, 6)).toEqual(["--force", "--sign", "7923EF6F18FC92420AC74814675D4678853FD4C0", "--options", "runtime", "--timestamp=none"]);
    expect(call[call.indexOf("--launch-constraint-responsible") + 1]).toMatch(/\/launch-constraint\.plist$/);
    // Whether or not the release carries a second Node, which is the Node's own condition; and never where macOS has none.
    const locked = (major: string, second: boolean): boolean => signed([helper, ...PATHS], major, second).calls.find((one) => one.at(-1) === `/nowhere/Yam.app${helper}`)!.includes("--launch-constraint-responsible");
    expect([locked("27", false), locked("14", false), locked("13", true)]).toEqual([true, true, false]);
    expect(calls.filter((one) => one.some((word) => word.endsWith("/entitlements.capture.plist")))).toHaveLength(1);
  });

  it("writes the constraint's file before it signs with it", () => {
    const work = mkdtempSync(join(tmpdir(), "yam-constraint-file-"));
    try {
      const ran = bash(
        `YAM_WORK="${work}"; VERSION=0.2.15; signing_order() { printf '%s\\n' "$1${NODE}" "$1/Contents/MacOS/Yam"; }; macos_major() { echo 27; }; has_outside_node() { return 0; }; ` +
          `codesign() { for word in "$@"; do case "$word" in */launch-constraint.plist) cat "$word";; esac; done; }; sign_app /nowhere/Yam.app AB`,
      );
      expect(ran.status).toBe(0);
      expect(ran.stdout).toContain("<key>signing-identifier</key>");
    } finally {
      rmSync(work, { recursive: true, force: true });
    }
  });

  it("on macOS 13, whose codesign has no such option, signs the Node without it and says what that leaves open", () => {
    const { status, stdout, calls } = signed(PATHS, "13");
    expect(status).toBe(0);
    expect(calls).toHaveLength(PATHS.length);
    expect(calls.filter((one) => one.includes("--launch-constraint-responsible"))).toEqual([]);
    expect(stdout).toMatch(/macOS 13 cannot restrict which program starts the Node inside Yam/);
    expect(signed(PATHS, "14").calls.filter((one) => one.includes("--launch-constraint-responsible"))).toHaveLength(1);
    expect(signed(PATHS, "27").stdout).not.toMatch(/cannot restrict/);
  });

  it("checks afterwards that the Node carries the constraint, and stops the install when it does not", () => {
    const verify = (shown: string, major = "27", carriesSecondNode = true) => {
      const work = mkdtempSync(join(tmpdir(), "yam-constraint-verify-"));
      try {
        return bash(
          `YAM_WORK="${work}"; macos_major() { echo ${major}; }; has_outside_node() { return ${carriesSecondNode ? "0" : "1"}; }; ` +
            `codesign() { case "$1" in --verify) return 0;; -d) if [ "$2" = "-r-" ]; then echo 'designated => identifier "com.svatah.yam" and certificate leaf = H"ab"'; else printf '%s\\n' '${shown}' >&2; fi;; esac; }; ` +
            `verify_app /nowhere/Yam.app AB`,
        );
      } finally {
        rmSync(work, { recursive: true, force: true });
      }
    };
    const constrained = verify("Identifier=node\nLaunch Constraints:\n\tHas Responsible Launch Constraints");
    expect(constrained.stderr).toBe("");
    expect(constrained.status).toBe(0);
    const bare = verify("Identifier=node");
    expect(bare.status).not.toBe(0);
    expect(bare.stderr).toContain("the Node inside Yam is not restricted to Yam");
    // macOS 13 signed it without the constraint, and said so: nothing to check there.
    expect(verify("Identifier=node", "13").status).toBe(0);
    // Nor in a release that was signed without it because it carries no second Node.
    expect(verify("Identifier=node", "27", false).status).toBe(0);
  });

  it("checks afterwards that the capture helper carries it too, in a release that has one", () => {
    const verify = (helper: string, major = "27", present = true) => {
      const work = mkdtempSync(join(tmpdir(), "yam-helper-verify-"));
      try {
        mkdirSync(join(work, "Yam.app", "Contents", "Helpers"), { recursive: true });
        if (present) writeFileSync(join(work, "Yam.app", "Contents", "Helpers", "yam-capture"), "");
        return bash(
          `YAM_WORK="${work}"; macos_major() { echo ${major}; }; has_outside_node() { return 0; }; ` +
            `codesign() { case "$1" in --verify) return 0;; -d) if [ "$2" = "-r-" ]; then echo 'designated => identifier "com.svatah.yam" and certificate leaf = H"ab"'; else case "$3" in */yam-capture) echo '${helper}' >&2;; *) echo 'Has Responsible Launch Constraints' >&2;; esac; fi;; esac; }; ` +
            `verify_app "${work}/Yam.app" AB`,
        );
      } finally {
        rmSync(work, { recursive: true, force: true });
      }
    };
    expect(verify("Has Responsible Launch Constraints").status).toBe(0);
    const bare = verify("Identifier=com.svatah.yam.capture");
    expect(bare.status).not.toBe(0);
    expect(bare.stderr).toContain("the capture helper inside Yam is not restricted to Yam");
    expect(verify("", "13").status).toBe(0);
    expect(verify("", "27", false).status).toBe(0);
  });

  it("leaves the Node of a release with no second Node (0.2.14 and earlier) as it was: nothing else could run its yam command", () => {
    const { status, stdout, calls } = signed(PATHS, "27", false);
    expect(status).toBe(0);
    expect(calls).toHaveLength(PATHS.length);
    expect(calls.filter((one) => one.includes("--launch-constraint-responsible"))).toEqual([]);
    expect(stdout).not.toMatch(/cannot restrict/);
  });

  it("knows a release that carries the second Node by its two files", () => {
    const app = mkdtempSync(join(tmpdir(), "yam-carries-"));
    try {
      const yam = join(app, "Contents", "Resources", "yam");
      mkdirSync(yam, { recursive: true });
      expect(bash(`has_outside_node "${app}"`).status).toBe(1);
      writeFileSync(join(yam, "runtime-node.gz"), "");
      expect(bash(`has_outside_node "${app}"`).status).toBe(1);
      writeFileSync(join(yam, "runtime-node.sha256"), "");
      expect(bash(`has_outside_node "${app}"`).status).toBe(0);
    } finally {
      rmSync(app, { recursive: true, force: true });
    }
  });
});

describe("the signing key's own keychain, locked except while an install signs (BN-2)", () => {
  const LOGIN = "/Users/someone/Library/Keychains/login.keychain-db";
  const OLD = "7923EF6F18FC92420AC74814675D4678853FD4C0";
  const NEW = "A45DE0519886C5F68B6FDD705ECBE960B09458D3";

  /**
   * Runs `body` with a `security` and a `tccutil` that record their arguments, one call a line. `own` and `login`
   * are the valid "Yam Local Signing" identities each keychain answers with; `unlocks` is the exit of each
   * unlock in turn. A prompt goes through `on_tty`, which here runs its command with no terminal.
   */
  function withKeychains(
    body: string,
    options: { exists: boolean; own?: string; login?: string; unlocks?: number[]; listed?: boolean; tty?: boolean },
  ): { status: number | null; stdout: string; stderr: string; calls: string[] } {
    const work = mkdtempSync(join(tmpdir(), "yam-keychain-"));
    const keychain = join(work, "yam-signing.keychain-db");
    if (options.exists) writeFileSync(keychain, "");
    const listing = (sha: string | undefined) => (sha ? `  1) ${sha} \\"Yam Local Signing\\"\\n     1 valid identities found` : "     0 valid identities found");
    const list = [LOGIN, ...(options.listed ? [keychain] : [])].map((one) => `    \\"${one}\\"`).join("\\n");
    try {
      const ran = bash(
        `YAM_WORK="${work}"; export YAM_SIGNING_KEYCHAIN="${keychain}"; UNLOCKS="${(options.unlocks ?? [0]).join(" ")}"; ` +
          `has_tty() { return ${options.tty === false ? "1" : "0"}; }; press_return() { :; }; on_tty() { "$@"; }; ` +
          `login_keychain() { echo "${LOGIN}"; }; ` +
          `make_identity() { echo made-identity >>"${work}/calls"; MADE=1; }; ` +
          `tccutil() { echo "tccutil $*" >>"${work}/calls"; }; ` +
          `security() { echo "security $*" >>"${work}/calls"; case "$1" in ` +
          `list-keychains) case "$*" in *" -s "*) :;; *) printf '${list}\\n';; esac;; ` +
          `create-keychain) : >"${keychain}";; ` +
          `unlock-keychain) set -- $UNLOCKS; code="$1"; shift; UNLOCKS="\${*:-0}"; return "$code";; ` +
          `find-identity) case "$*" in *"${keychain}"*) if [ -n "\${MADE:-}" ]; then printf '  1) ${NEW} "Yam Local Signing"\\n'; else printf '${listing(options.own)}\\n'; fi;; ` +
          `*) printf '${listing(options.login)}\\n';; esac;; esac; }; ` +
          body,
      );
      const calls = existsSync(join(work, "calls")) ? readFileSync(join(work, "calls"), "utf8").trim().split("\n").map((one) => one.split(keychain).join("<own>").split(LOGIN).join("<login>")) : [];
      return { status: ran.status, stdout: ran.stdout, stderr: ran.stderr, calls };
    } finally {
      rmSync(work, { recursive: true, force: true });
    }
  }

  it("is a file of its own beside the login keychain, and YAM_SIGNING_KEYCHAIN names another", () => {
    expect(out("signing_keychain", { HOME: "/Users/someone" })).toBe("/Users/someone/Library/Keychains/yam-signing.keychain-db");
    expect(out("signing_keychain", { HOME: "/Users/someone", YAM_SIGNING_KEYCHAIN: "/elsewhere/k.keychain-db" })).toBe("/elsewhere/k.keychain-db");
  });

  it("never holds the passphrase: macOS's own security tool asks for it on the terminal, and no command line carries it", () => {
    const calls = source.split("\n").filter((line) => /\bsecurity (create-keychain|unlock-keychain|set-key-partition-list)\b/.test(line) && !line.trim().startsWith("#"));
    expect(calls.map((line) => /security ([a-z-]+)/.exec(line)![1]).sort()).toEqual(["create-keychain", "set-key-partition-list", "unlock-keychain"]);
    for (const line of calls) {
      expect(line, line).toMatch(/^\s*(if ! )?on_tty security /);
      expect(line, line).not.toMatch(/ -[pkP] /);
    }
    expect(source).toMatch(/on_tty\(\) \{ "\$@" <\/dev\/tty; \}/);
    expect(source).not.toMatch(/read -r?s/);
  });

  it("locks itself when the Mac sleeps and after five minutes", () => {
    expect(source).toContain('security set-keychain-settings -l -u -t 300 "$KEYCHAIN" </dev/null');
  });

  it("with the keychain there: puts it on the search list, unlocks it by asking, and signs with the identity in it", () => {
    const ran = withKeychains(`ensure_identity && echo "IDENTITY=$IDENTITY OLD=$OLD_IDENTITY"`, { exists: true, own: NEW });
    expect(ran.stderr).toBe("");
    expect(ran.status).toBe(0);
    expect(ran.stdout).toContain(`IDENTITY=${NEW} OLD=`);
    expect(ran.calls).toEqual([
      "security list-keychains -d user",
      "security list-keychains -d user -s <login> <own>",
      "security unlock-keychain <own>",
      "security find-identity -v -p codesigning <own>",
      "security find-identity -v -p codesigning <login>",
    ]);
  });

  it("with no keychain yet: makes it by asking, sets its lock, and makes the identity in it", () => {
    const ran = withKeychains(`ensure_identity && echo "IDENTITY=$IDENTITY KEYCHAIN=$KEYCHAIN"`, { exists: false });
    expect(ran.stderr).toBe("");
    expect(ran.status).toBe(0);
    expect(ran.stdout).toContain(`IDENTITY=${NEW}`);
    expect(ran.stdout).toContain("choose a passphrase");
    expect(ran.calls).toEqual([
      "security find-identity -v -p codesigning <login>",
      "security create-keychain <own>",
      "security set-keychain-settings -l -u -t 300 <own>",
      "security list-keychains -d user",
      "security list-keychains -d user -s <login> <own>",
      "made-identity",
      "security find-identity -v -p codesigning <own>",
    ]);
  });

  it("puts the identity into that keychain and lets codesign use the key there without a dialog", () => {
    expect(source).toMatch(/security import "\$dir\/identity\.p12" -k "\$KEYCHAIN" -f pkcs12 -P "\$pass" -x -T \/usr\/bin\/codesign/);
    expect(source).toContain('on_tty security set-key-partition-list -S apple-tool:,apple:,codesign: -s "$KEYCHAIN"');
    expect(source).not.toContain("choose Always Allow. It may");
  });

  it("signs from that keychain only", () => {
    const work = mkdtempSync(join(tmpdir(), "yam-sign-from-"));
    try {
      const ran = bash(
        `YAM_WORK="${work}"; VERSION=0.2.16; KEYCHAIN=/k/yam-signing.keychain-db; signing_order() { printf '%s\\n' "$1/Contents/MacOS/Yam"; }; macos_major() { echo 27; }; has_outside_node() { return 0; }; ` +
          `codesign() { echo "$*"; }; sign_app /nowhere/Yam.app ${NEW}`,
      );
      expect(ran.status).toBe(0);
      expect(ran.stdout).toContain(`--force --sign ${NEW} --options runtime --timestamp=none --keychain /k/yam-signing.keychain-db`);
    } finally {
      rmSync(work, { recursive: true, force: true });
    }
  });

  it("says before anything is made that the old key in the login keychain is replaced, and that macOS asks for Yam's permissions once more", () => {
    const ran = withKeychains(`ensure_identity && echo "OLD=$OLD_IDENTITY"`, { exists: false, login: OLD });
    expect(ran.status).toBe(0);
    expect(ran.stdout).toContain(`OLD=${OLD}`);
    expect(ran.stdout).toMatch(/until now Yam's signing key was in your login keychain/i);
    expect(ran.stdout).toMatch(/macOS will ask for Yam's permissions once more/);
    expect(ran.stdout.indexOf("once more")).toBeLessThan(ran.stdout.indexOf("choose a passphrase"));
    // the old one is still there while the new app is not installed
    expect(ran.calls.filter((one) => one.includes("delete-identity") || one.startsWith("tccutil"))).toEqual([]);
  });

  it("after the install, deletes the old key from the login keychain and resets what macOS recorded for Yam under it", () => {
    const retire = (set: string) => withKeychains(`KEYCHAIN="$(signing_keychain)"; LOGIN_KEYCHAIN="${LOGIN}"; ${set} retire_old_identity`, { exists: true, own: NEW, login: OLD });
    const moved = retire(`OLD_IDENTITY=${OLD}; IDENTITY_IS_NEW=1;`);
    expect(moved.status).toBe(0);
    expect(moved.calls).toEqual([`security delete-identity -Z ${OLD} <login>`, "tccutil reset All com.svatah.yam"]);
    // a new key with nothing to delete (the passphrase was lost): what macOS recorded is still reset
    expect(retire(`OLD_IDENTITY=""; IDENTITY_IS_NEW=1;`).calls).toEqual(["tccutil reset All com.svatah.yam"]);
    // an old key left behind by an install that stopped: deleted, and the permissions Yam already has again are kept
    expect(retire(`OLD_IDENTITY=${OLD}; IDENTITY_IS_NEW="";`).calls).toEqual([`security delete-identity -Z ${OLD} <login>`]);
    expect(retire(`OLD_IDENTITY=""; IDENTITY_IS_NEW="";`).calls).toEqual([]);
  });

  it("locks the keychain and takes it off the search list again, also when the install stops early", () => {
    const ran = withKeychains(`ensure_identity && close_signing_keychain && close_signing_keychain`, { exists: true, own: NEW });
    expect(ran.status).toBe(0);
    expect(ran.calls.slice(-2)).toEqual(["security lock-keychain <own>", "security list-keychains -d user -s <login>"]);
    // closed as soon as the app is signed and checked, and again by the trap whatever happened
    const main = source.slice(source.indexOf("\nmain() {"));
    expect(main.indexOf("close_signing_keychain", main.indexOf("verify_app"))).toBeLessThan(main.indexOf("install_app"));
    expect(main).toMatch(/trap 'close_signing_keychain; rm -rf "\$YAM_WORK"' EXIT/);
  });

  it("takes a keychain a stopped install left on the search list off it again, and does not list it twice", () => {
    const ran = withKeychains(`ensure_identity && close_signing_keychain`, { exists: true, own: NEW, listed: true });
    expect(ran.status).toBe(0);
    expect(ran.calls.filter((one) => one.includes(" -s "))).toEqual(["security list-keychains -d user -s <login> <own>", "security list-keychains -d user -s <login>"]);
  });

  it("asks three times for the passphrase, then stops and says how to start again with a new key", () => {
    const second = withKeychains(`ensure_identity && echo "IDENTITY=$IDENTITY"`, { exists: true, own: NEW, unlocks: [1, 0] });
    expect(second.status).toBe(0);
    expect(second.calls.filter((one) => one.includes("unlock-keychain"))).toHaveLength(2);
    const never = withKeychains(`ensure_identity`, { exists: true, own: NEW, unlocks: [1, 1, 1, 1] });
    expect(never.status).not.toBe(0);
    expect(never.calls.filter((one) => one.includes("unlock-keychain"))).toHaveLength(3);
    expect(never.stderr).toMatch(/move .*yam-signing\.keychain-db to the Trash and run this again/);
    expect(never.stderr).toMatch(/permissions once more/);
    expect(never.calls.at(-1)).toBe("security list-keychains -d user -s <login>");
  });

  it("stops before it makes anything when there is no terminal to ask on", () => {
    const ran = withKeychains(`ensure_identity`, { exists: false, tty: false });
    expect(ran.status).not.toBe(0);
    expect(ran.stderr).toMatch(/Terminal window on this Mac/);
    expect(ran.calls.filter((one) => one.includes("create-keychain"))).toEqual([]);
  });

  it("stops when the keychain holds no valid identity, or more than one, without touching the login keychain's", () => {
    const empty = withKeychains(`ensure_identity`, { exists: true, login: OLD });
    expect(empty.status).not.toBe(0);
    expect(empty.stderr).toMatch(/holds no "Yam Local Signing" that can sign/);
    expect(empty.calls.filter((one) => one.includes("delete-identity"))).toEqual([]);
  });
});
