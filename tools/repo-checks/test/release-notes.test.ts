/**
 * The text of a GitHub release (0.2.11, docs/spec/computer-control/release-0.2.11.md § 2):
 * `scripts/release-notes.mjs` prints the version's CHANGELOG section without its
 * heading, then how to install, and refuses a tag that is not the version or a
 * version the CHANGELOG has no section for. Run against the repository's own
 * CHANGELOG, so a bump without notes fails here before it fails on a tag.
 */
import { describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fromRoot } from "../src/repo.js";

const SCRIPT = fromRoot("scripts", "release-notes.mjs");
const VERSION = (JSON.parse(readFileSync(fromRoot("package.json"), "utf8")) as { version: string }).version;

const notes = (...args: string[]) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: "utf8" });

describe("scripts/release-notes.mjs", () => {
  it("prints the current version's CHANGELOG section without its heading, then how to install", () => {
    const ran = notes();
    expect(ran.status, ran.stderr).toBe(0);
    const body = ran.stdout;
    expect(body).not.toMatch(/^## \[/m);
    const changelog = readFileSync(fromRoot("CHANGELOG.md"), "utf8");
    const section = changelog.split(`## [${VERSION}]`)[1]!.split("\n## [")[0]!;
    // The section's first line after the heading (its date) is dropped with it; the rest is there, in order.
    const firstLine = section.split("\n").slice(1).find((line) => line.trim() !== "")!;
    expect(body.startsWith(firstLine)).toBe(true);
    expect(body.indexOf("## Install")).toBeGreaterThan(body.indexOf(firstLine));
  });

  it("says how to install on a Mac with the script that signs Yam there, on Ubuntu for either machine, and that Windows comes later", () => {
    const body = notes().stdout;
    expect(body).toContain("curl -fsSL https://github.com/SvatahLabs/Yam/releases/latest/download/install-yam-macos.sh | bash");
    expect(body).toContain('"Yam Local Signing"');
    expect(body).toContain("no Apple Developer ID");
    expect(body).toContain(`yam_${VERSION}_amd64.deb`);
    expect(body).toContain(`yam_${VERSION}_arm64.deb`);
    expect(body).toContain("sha256sum --check --ignore-missing SHA256SUMS");
    expect(body).toContain("sudo apt install ./yam_*_$(dpkg --print-architecture).deb");
    expect(body).toMatch(/\*\*Windows\*\* comes later/);
  });

  it("accepts the tag v<version>", () => {
    expect(notes("--tag", `v${VERSION}`).status).toBe(0);
  });

  it("refuses a tag that is not the version, saying what to do", () => {
    const ran = notes("--tag", "v0.0.1");
    expect(ran.status).toBe(1);
    expect(ran.stdout).toBe("");
    expect(ran.stderr).toContain(`tag v${VERSION}, or bump the version first`);
  });

  it("refuses a version the CHANGELOG has no section for, rather than publish an empty page", () => {
    const ran = notes("--version", "9.9.9");
    expect(ran.status).toBe(1);
    expect(ran.stdout).toBe("");
    expect(ran.stderr).toContain('no "## [9.9.9]" section');
  });

  it("stops at the next version's section", () => {
    const body = notes("--version", "0.2.10").stdout;
    expect(body).toContain("A declined prompt is no longer recorded as the person's no.");
    expect(body).not.toContain("Installing a GitHub release, without an Apple Developer ID");
  });
});
