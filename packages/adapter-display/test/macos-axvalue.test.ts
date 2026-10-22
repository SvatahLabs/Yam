/**
 * A window's AX refused every move and resize on macOS (wave 4, the guest's
 * bench3: -25200 and -25201): the helper's AXValue, bound as a pointer, went
 * to AX as another object. The helper's own `axValue` runs here under JXA, as
 * the helper does, and its type is read back with CoreFoundation's. Nothing
 * reaches a window, an application or the input of the Mac it runs on.
 */
import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { MACOS_HELPER } from "../src/drivers/macos-helper.js";

/** The helper's own definition of `name`, from its source: a function to the next, or a line. */
function definition(name: string): string {
  const fn = new RegExp(`^function ${name}\\(.*?(?=^function |^/\\*|^var |^bind\\()`, "ms").exec(MACOS_HELPER);
  if (fn) return fn[0];
  const line = new RegExp(`^(?:var ${name} =|bind\\('${name}').*$`, "m").exec(MACOS_HELPER);
  if (!line) throw new Error(`the helper has no ${name}`);
  return line[0];
}

describe.skipIf(process.platform !== "darwin")("the helper's AXValue, as AX receives it (CA-D06)", () => {
  it("is an AXValue holding the point and the size sent", () => {
    const script = [
      "ObjC.import('Foundation'); ObjC.import('ApplicationServices');",
      "function bind(name, signature) { ObjC.bindFunction(name, signature); }",
      definition("AXValueCreate"),
      definition("B64"),
      definition("bytesOf"),
      definition("doublesData"),
      definition("axValue"),
      "function run() {",
      "  var point = axValue(1, 260, 240), size = axValue(2, 500, 320);",
      "  return JSON.stringify({ ax: $.AXValueGetTypeID(), point: $.CFGetTypeID(point), size: $.CFGetTypeID(size), at: point.description.js, of: size.description.js });",
      "}",
    ].join("\n");
    const ran = spawnSync("/usr/bin/osascript", ["-l", "JavaScript", "-e", script], { encoding: "utf8", timeout: 30_000 });
    expect(ran.status, ran.stderr).toBe(0);
    const got = JSON.parse(ran.stdout) as { ax: number; point: number; size: number; at: string; of: string };
    expect(got.point).toBe(got.ax);
    expect(got.size).toBe(got.ax);
    expect(got.at).toContain("x:260.000000 y:240.000000");
    expect(got.of).toContain("w:500.000000 h:320.000000");
  });
});
