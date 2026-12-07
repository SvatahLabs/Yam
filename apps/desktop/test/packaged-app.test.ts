/**
 * Where the Playwright suites look for the packaged app (0.2.11).
 *
 * The guest run of 0.2.11 packaged only the suites' own build, `out-test/…/Yam
 * Test.app`. `shell.spec.ts` found it; `record-in-do.spec.ts` looked in `out/`
 * alone, for `Yam.app`, and its three cases skipped with nothing but "3 skipped"
 * to say so. Both now ask `packaged-app.ts`, and these cases hold it to the
 * order and to being the only place the suites look.
 */
import { describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { NO_PACKAGED_APP, packagedApp } from "./packaged-app";

function fakeMacApp(appDir: string, directory: string, product: string): string {
  const executable = join(appDir, directory, `${product}-darwin-arm64`, `${product}.app`, "Contents", "MacOS", product);
  mkdirSync(dirname(executable), { recursive: true });
  writeFileSync(executable, "");
  return executable;
}

describe("packagedApp", () => {
  it("finds the suites' own build, Yam Test in out-test, when nothing else is packaged", () => {
    const appDir = mkdtempSync(join(tmpdir(), "yam-packaged-"));
    const testBuild = fakeMacApp(appDir, "out-test", "Yam Test");
    expect(packagedApp(appDir)).toBe(testBuild);
  });

  it("prefers out-test to out, so the suites never drive the product build beside a gate", () => {
    const appDir = mkdtempSync(join(tmpdir(), "yam-packaged-"));
    fakeMacApp(appDir, "out", "Yam");
    const testBuild = fakeMacApp(appDir, "out-test", "Yam Test");
    expect(packagedApp(appDir)).toBe(testBuild);
  });

  it("accepts the product build in out when that is all there is", () => {
    const appDir = mkdtempSync(join(tmpdir(), "yam-packaged-"));
    const product = fakeMacApp(appDir, "out", "Yam");
    expect(packagedApp(appDir)).toBe(product);
  });

  it("finds the Linux test build's executable, yam-test (W5-51)", () => {
    const appDir = mkdtempSync(join(tmpdir(), "yam-packaged-"));
    const executable = join(appDir, "out-test", "yam-test-linux-arm64", "yam-test");
    mkdirSync(dirname(executable), { recursive: true });
    writeFileSync(executable, "");
    expect(packagedApp(appDir)).toBe(executable);
  });

  it("finds nothing in a checkout with nothing packaged, and the skip says what to run", () => {
    expect(packagedApp(mkdtempSync(join(tmpdir(), "yam-packaged-")))).toBeUndefined();
    expect(NO_PACKAGED_APP).toContain("out-test");
    expect(NO_PACKAGED_APP).toContain("package-app.mjs --test");
  });

  it("is the only place either suite looks", () => {
    for (const spec of ["shell.spec.ts", "record-in-do.spec.ts"]) {
      const text = readFileSync(join(dirname(fileURLToPath(import.meta.url)), spec), "utf8");
      expect(text, spec).toContain('import { NO_PACKAGED_APP, packagedApp } from "./packaged-app";');
      expect(text, spec).toContain("const executable = packagedApp(APP_DIR);");
      expect(text, `${spec} has its own search`).not.toMatch(/function packagedApp/);
    }
  });
});
