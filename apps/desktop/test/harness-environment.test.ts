/**
 * BN-3: the installed Yam takes nothing it starts from its environment.
 *
 * Yam.app read three variables that choose what it starts: `YAM_CLI` (the
 * script its Node runs as the service and the broker), `YAM_NODE` (the program
 * that runs it) and `YAM_MCP_TEST_COMMAND` (what "Test the connection"
 * starts). A program running as the person could set one for the login
 * session (`launchctl setenv`) and have Yam opened; Yam.app then started that
 * program itself, so macOS answered for it as Yam. Measured on macOS 27.2.1 on
 * 2026-12-24 with Screen Recording and Accessibility on for Yam: with
 * `YAM_NODE`, and with `YAM_CLI`, the named program took a picture of the
 * screen as Yam's child.
 *
 * So a packaged macOS build drops the three before anything reads them. The
 * test build keeps them: the suites that drive a packaged app point it at the
 * workspace's CLI. It is told apart by its bundle id, which is written into
 * the bundle when it is packaged and is not Yam's, so macOS holds it to
 * permissions of its own and nothing set at run time makes the installed Yam
 * one.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { TEST_BUNDLE_ID } from "../build/packaged-name.js";
import { HARNESS_VARIABLES, dropHarnessVariables, readsHarnessVariables, type HarnessFacts } from "../src/main/harness-environment.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const installed: HarnessFacts = { packaged: true, platform: "darwin", bundleId: "com.svatah.yam" };
const set = (): Record<string, string | undefined> => ({
  YAM_CLI: "/Users/person/elsewhere/bin.js",
  YAM_NODE: "/Users/person/elsewhere/node",
  YAM_MCP_TEST_COMMAND: '["/Users/person/elsewhere/program"]',
  YAM_A11Y: "1",
  PATH: "/usr/bin:/bin",
});

describe("which Yam reads YAM_CLI, YAM_NODE and YAM_MCP_TEST_COMMAND (BN-3)", () => {
  it("names the three, and no other", () => {
    expect([...HARNESS_VARIABLES]).toEqual(["YAM_CLI", "YAM_NODE", "YAM_MCP_TEST_COMMAND"]);
  });

  it("the packaged macOS build with Yam's bundle id reads none of them", () => {
    expect(readsHarnessVariables(installed)).toBe(false);
  });

  it("the test build, which has a bundle id of its own, keeps them", () => {
    expect(TEST_BUNDLE_ID).toBe("com.svatah.yam.test");
    expect(readsHarnessVariables({ ...installed, bundleId: TEST_BUNDLE_ID })).toBe(true);
  });

  it("a packaged macOS build whose bundle id cannot be read, or is anything else, reads none", () => {
    expect(readsHarnessVariables({ ...installed, bundleId: undefined })).toBe(false);
    expect(readsHarnessVariables({ ...installed, bundleId: "com.example.other" })).toBe(false);
    // Not a prefix match: a longer id that starts as the test build's is not the test build.
    expect(readsHarnessVariables({ ...installed, bundleId: `${TEST_BUNDLE_ID}.more` })).toBe(false);
  });

  it("a development run keeps them, and so do the Linux and Windows builds, where no permission of Yam's own is at stake", () => {
    expect(readsHarnessVariables({ ...installed, packaged: false })).toBe(true);
    expect(readsHarnessVariables({ packaged: true, platform: "linux", bundleId: undefined })).toBe(true);
    expect(readsHarnessVariables({ packaged: true, platform: "win32", bundleId: undefined })).toBe(true);
  });
});

describe("dropping them from the environment the app and its children see (BN-3)", () => {
  it("the installed Yam: the three are gone, the rest is as it was, and it says which were set", () => {
    const env = set();
    expect(dropHarnessVariables(env, installed)).toEqual(["YAM_CLI", "YAM_NODE", "YAM_MCP_TEST_COMMAND"]);
    expect(env).toEqual({ YAM_A11Y: "1", PATH: "/usr/bin:/bin" });
    expect("YAM_CLI" in env).toBe(false);
  });

  it("the installed Yam with none set: nothing to say", () => {
    const env: Record<string, string | undefined> = { PATH: "/usr/bin:/bin" };
    expect(dropHarnessVariables(env, installed)).toEqual([]);
    expect(env).toEqual({ PATH: "/usr/bin:/bin" });
  });

  it("the test build and a development run: nothing is dropped", () => {
    for (const facts of [{ ...installed, bundleId: TEST_BUNDLE_ID }, { ...installed, packaged: false }]) {
      const env = set();
      expect(dropHarnessVariables(env, facts)).toEqual([]);
      expect(env).toEqual(set());
    }
  });
});

describe("where it is wired (BN-3)", () => {
  const main = readFileSync(join(HERE, "..", "src", "main", "index.ts"), "utf8");
  const forge = readFileSync(join(HERE, "..", "forge.config.ts"), "utf8");

  it("the app drops them from its own environment before anything that reads one is defined or run", () => {
    const dropped = main.indexOf("dropHarnessVariables(process.env,");
    expect(dropped).toBeGreaterThan(0);
    // After the imports, and before the first function that reads the environment.
    expect(dropped).toBeGreaterThan(main.lastIndexOf("\nimport "));
    expect(dropped).toBeLessThan(main.indexOf("function cliPath("));
    expect(dropped).toBeLessThan(main.indexOf("function nodeRuntime("));
    // The facts are the build's own: whether it is packaged, and the bundle id in its own Info.plist.
    const call = main.slice(dropped, main.indexOf("\n});", dropped));
    expect(call).toContain("app.isPackaged");
    expect(call).toContain("bundleIdOf(");
    expect(call).not.toMatch(/process\.env\[/);
    expect(call).not.toContain("commandLine");
  });

  it("the test build's bundle id is one constant, which the packager and the app both use", () => {
    expect(forge).toContain("appBundleId: testBuild ? TEST_BUNDLE_ID : ");
    expect(forge).not.toContain('"com.svatah.yam.test"');
  });
});
