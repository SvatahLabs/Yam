/**
 * A packaged Yam refuses debugging switches unless a person turned on the
 * developer setting (computer-control design §10.2, D11, CA-F04).
 *
 * The rule is a function of the command line, whether the build is packaged and
 * the setting, so it is run here without Electron; the main process is read to
 * hold that it asks before the app is ready, which is before Chromium opens the
 * port. Shown failing without the guard: with `debuggingRefusal` answering
 * `undefined` throughout, the first case fails.
 */
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { debuggingAllowed, debuggingRefusal, debuggingSwitchesIn, developerSetting, developerSettingPath } from "../src/main/debugging.js";

const settingPath = "/home/me/.config/Yam/developer.json";

describe("debugging switches in a packaged build (D11)", () => {
  it("refuses each switch that lets another program drive or inspect the app", () => {
    for (const argv of [
      ["/opt/Yam/yam", "--remote-debugging-port=9222"],
      ["/opt/Yam/yam", "--remote-debugging-pipe"],
      ["/opt/Yam/yam", "--inspect"],
      ["/opt/Yam/yam", "--inspect-brk=9229"],
    ]) {
      const refusal = debuggingRefusal({ packaged: true, argv, allowed: false, settingPath });
      expect(refusal, argv[1]).toContain(`Yam was started with ${argv[1]!.split("=")[0]!}`);
      expect(refusal).toContain(settingPath);
    }
  });

  it("names every switch it found, once", () => {
    expect(debuggingSwitchesIn(["yam", "--remote-debugging-port=1", "--inspect", "--remote-debugging-port=2", "--lang=en"])).toEqual([
      "remote-debugging-port",
      "inspect",
    ]);
  });

  it("starts as before when the build is not packaged, the setting is on, or there is no switch", () => {
    const argv = ["yam", "--remote-debugging-port=9222"];
    expect(debuggingRefusal({ packaged: false, argv, allowed: false, settingPath })).toBeUndefined();
    expect(debuggingRefusal({ packaged: true, argv, allowed: true, settingPath })).toBeUndefined();
    expect(debuggingRefusal({ packaged: true, argv: ["yam", "--lang=en"], allowed: false, settingPath })).toBeUndefined();
  });

  it("counts the setting only when it says so and nobody else can write it", () => {
    const dir = mkdtempSync(join(tmpdir(), "yam-developer-"));
    try {
      const path = developerSettingPath(dir);
      expect(debuggingAllowed(path)).toBe(false);
      writeFileSync(path, JSON.stringify({ allowDebugging: true }), { mode: 0o600 });
      chmodSync(path, 0o600);
      expect(debuggingAllowed(path)).toBe(true);
      if (process.platform !== "win32") {
        chmodSync(path, 0o622);
        expect(debuggingAllowed(path)).toBe(false);
        chmodSync(path, 0o600);
      }
      writeFileSync(path, JSON.stringify({ allowDebugging: "yes" }));
      expect(debuggingAllowed(path)).toBe(false);
      writeFileSync(path, "not json");
      expect(debuggingAllowed(path)).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  /*
   * W4-144: Linux's packaged test build, with a setting its rig had just
   * checked (the app's uid, mode 600, `{"allowDebugging": true}`, at the path
   * the refusal named), refused in some launches and started in others, and
   * the refusal said only how to write the setting: which check it failed was
   * never said, so the cause was not found. Now the refusal says it.
   */
  it("says which check the setting failed, in the refusal (W4-144)", () => {
    const dir = mkdtempSync(join(tmpdir(), "yam-developer-"));
    try {
      const path = developerSettingPath(dir);
      const argv = ["yam", "--remote-debugging-port=9222"];
      const why = (): string => {
        const setting = developerSetting(path);
        return setting.allowed ? "allowed" : setting.why;
      };
      expect(why()).toMatch(/no file/i);
      writeFileSync(path, JSON.stringify({ allowDebugging: true }), { mode: 0o600 });
      chmodSync(path, 0o600);
      expect(developerSetting(path)).toEqual({ allowed: true });
      if (process.platform !== "win32") {
        chmodSync(path, 0o622);
        expect(why()).toMatch(/others can write it.*622/);
        chmodSync(path, 0o600);
      }
      writeFileSync(path, JSON.stringify({ allowDebugging: "yes" }));
      expect(why()).toMatch(/does not say \{"allowDebugging": true\}/);
      writeFileSync(path, "not json");
      expect(why()).toMatch(/not JSON/);
      const refusal = debuggingRefusal({ packaged: true, argv, allowed: false, settingPath: path, why: why() });
      expect(refusal).toContain(`The setting at ${path} was not counted: ${why()}`);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("is asked in the main process before the app is ready, and the switches are removed", () => {
    const main = readFileSync(new URL("../src/main/index.ts", import.meta.url), "utf8");
    const asked = main.indexOf("debuggingRefusal({");
    expect(asked).toBeGreaterThan(-1);
    expect(asked).toBeLessThan(main.indexOf("void app.whenReady()"));
    expect(main).toContain("app.commandLine.removeSwitch(name)");
    // And the window cannot turn it on: it is not a preference.
    expect(readFileSync(new URL("../src/main/preferences.ts", import.meta.url), "utf8")).not.toContain("allowDebugging");
  });
});
