/**
 * `yam surface doctor` covers every adapter, not the two desktop ones
 * (native-feedback D7).
 *
 * Readiness for the other six lived only in `probeAdapter`, which `surface
 * targets` and the support matrix read — so there were two readiness reporters
 * with different coverage, and every diagnostic pointed a stuck reader at the
 * narrower one. Someone whose first run failed for want of a browser was sent
 * to a command that had nothing to say about browsers.
 *
 * These cases use `http`, whose probe is `fetch` existing and spawns no
 * process, so the assertions are about this command rather than about what
 * happens to be installed on the machine running the suite.
 */
import { describe, expect, it } from "vitest";
import { EXIT } from "@svatah/yam-bindings-cli";
import { listAdapters } from "@svatah/yam-surface";
import { main, registerAllAdapters } from "../src/index.js";
import { checkAdapterReadiness } from "@svatah/yam-surface-control";
import { ADAPTERS, forAnotherPlatform, policyCheck } from "../src/commands/surface-doctor.js";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { writePolicy } from "@svatah/yam-surface-control";

async function cli(...argv: string[]): Promise<{ code: number; out: string; err: string }> {
  let out = "";
  let err = "";
  const code = await main(argv, {
    out: (text) => (out += `${text}\n`),
    err: (text) => (err += `${text}\n`),
  });
  return { code, out, err };
}

describe("surface doctor asks about every adapter (native-feedback D7)", () => {
  it("answers for an adapter that is not ax or uia", async () => {
    const { code, out } = await cli("surface", "doctor", "--adapter", "http");
    expect(code).toBe(EXIT.ok);
    expect(out).toContain("Web requests"); // in words; the id is in --json (W5-295)
  });

  it("refuses a name that is not an adapter, and lists the ones that are", async () => {
    const { code, err } = await cli("surface", "doctor", "--adapter", "chrome");
    expect(code).toBe(EXIT.usage);
    expect(err).toContain('"chrome" is not an adapter');
    for (const adapter of ["playwright", "bidi", "ax", "uia", "atspi", "process", "http", "appium"]) {
      expect(err).toContain(adapter);
    }
  });

  it("reports the host and the runtime whichever adapter was asked for", async () => {
    const { out } = await cli("surface", "doctor", "--adapter", "http");
    expect(out).toContain("This computer");
    expect(out).toContain("Yam's Node.js");
  });

  it("keeps the JSON shape the desktop gate parses", async () => {
    /*
     * `scripts/desktop-conformance.mjs` finds its check by `adapter` and
     * `name`, so those two fields are a contract and not a rendering choice.
     */
    const { out } = await cli("surface", "doctor", "--adapter", "http", "--json");
    const parsed = JSON.parse(out) as { checks: Array<{ adapter: string; name: string; ok: boolean }> };
    expect(parsed.checks.some((one) => one.adapter === "http" && one.name === "reachable")).toBe(true);
    for (const check of parsed.checks) {
      expect(typeof check.adapter).toBe("string");
      expect(typeof check.name).toBe("string");
      expect(typeof check.ok).toBe("boolean");
    }
  });

  it("asks about every adapter Yam registers, with nothing left out", () => {
    /*
     * The invariant, stated against the registry rather than against a live
     * run: an adapter added to `registerAllAdapters` and forgotten here would
     * be invisible to the one command a stuck reader is sent to.
     *
     * Asserted from the two lists rather than by running an unfiltered doctor,
     * which asks the network — an Appium `/status`, a BiDi endpoint — and
     * spawns `npx playwright --version`. That took ten seconds and added load
     * to a suite whose slowest cases are already timing-sensitive, to prove
     * something these two lists prove exactly.
     */
    registerAllAdapters();
    expect([...ADAPTERS].sort()).toEqual([...listAdapters()].sort());
  });

  /*
   * On a Mac whose screen was not ready, the doctor skipped the display
   * adapter as "for another platform", though wave 4 drives the screen on
   * macOS (scenario 8's doctor, run from Terminal; W4-86). Which platforms an
   * adapter is for is discovery's table, and the doctor answers by it.
   */
  it("skips an adapter as for another platform only where discovery says so (W4-86)", () => {
    expect(forAnotherPlatform("display", "darwin")).toBe(false);
    for (const adapter of ADAPTERS) {
      const platforms = checkAdapterReadiness(adapter, [adapter]).platform;
      for (const platform of ["darwin", "linux", "win32"] as const) {
        expect(forAnotherPlatform(adapter, platform), `${adapter} on ${platform}`).toBe(platforms.length > 0 && !platforms.includes(platform));
      }
    }
  });

  it("does not fail a machine for the servers it has not started", async () => {
    /*
     * A laptop with no Appium server is an ordinary laptop. A bare run that
     * exited 1 on it would teach everyone to ignore this command's exit code —
     * so reachability is advisory until an adapter is named with `--adapter`,
     * which is a declaration of intent and stays fatal.
     */
    const { out, code } = await cli("surface", "doctor", "--adapter", "appium", "--json");
    const parsed = JSON.parse(out) as {
      checks: Array<{ adapter: string; name: string; ok: boolean; advisory?: boolean }>;
    };
    const reachable = parsed.checks.find((one) => one.adapter === "appium" && one.name === "reachable");
    expect(reachable).toBeDefined();
    // Named, so it is fatal; and never advisory, which is what makes it so.
    expect(reachable?.advisory).toBeUndefined();
    expect(code).toBe(reachable?.ok === true ? EXIT.ok : EXIT.failed);
  });

});

/*
 * A denial or ask in the person's policy whose `exe:` names no program
 * (W5-78): kept, and said by the doctor as a warning, with each rule and how
 * to change it. A denial of TextEdit by the place Finder shows it,
 * /Applications, named no file on macOS 26, and a click on TextEdit went
 * through with it in force.
 */
describe("the doctor says a denial that names no program (W5-78)", () => {
  const rule = (id: string, scope: string[]) => ({
    id,
    principal: "agent:*",
    permission: "input.pointer" as const,
    scope,
    effect: "deny" as const,
    lifetime: { kind: "always" as const },
    attendance: "attended" as const,
    origin: "policy" as const,
    createdBy: "a person",
    createdAt: "2026-11-01T00:00:00.000Z",
  });

  it("warns, naming the denial, that it stops nothing, and how to change it", () => {
    const state = mkdtempSync(join(tmpdir(), "yam-doctor-policy-"));
    try {
      const nowhere = join(state, "Not Here.app", "Contents", "MacOS", "Not Here");
      writePolicy(state, [rule("g_dead", [`exe:${nowhere}`]), rule("g_live", [`exe:${process.execPath}`])]);
      const check = policyCheck(state);
      expect(check).toMatchObject({ adapter: "access", name: "denials", ok: false, advisory: true, detail: "1 denial or ask names no program, so it stops nothing" });
      expect(check?.fix).toContain(`g_dead (deny input.pointer exe:${nowhere}): This denial names no program, so it stops nothing: there is no program at ${nowhere}.`);
      expect(check?.fix).toContain(`Change its path in ${join(state, "access", "policy.json")}, or revoke it: yam access revoke <id>.`);
    } finally {
      rmSync(state, { recursive: true, force: true });
    }
  });

  it("says nothing when every denial names a program, or there is no policy", () => {
    const state = mkdtempSync(join(tmpdir(), "yam-doctor-policy-"));
    try {
      expect(policyCheck(state)).toBeUndefined();
      writePolicy(state, [rule("g_live", [`exe:${process.execPath}`, "TextEdit"])]);
      expect(policyCheck(state)).toBeUndefined();
    } finally {
      rmSync(state, { recursive: true, force: true });
    }
  });
});
