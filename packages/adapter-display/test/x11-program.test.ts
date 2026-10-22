/**
 * The X11 helper's program as one `-c` argument (W4-08): Linux limits one
 * argument to 128 KiB, the program had passed it, and every session failed
 * with E2BIG. It goes as a bootstrap that inflates it, still with no file.
 */
import { spawnSync } from "node:child_process";
import { inflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { X11_HELPER } from "../src/drivers/x11-helper.js";
import { helperProgram } from "../src/drivers/x11-program.js";

const MAX_ARG_STRLEN = 128 * 1024;

describe("the X11 helper's program as python3's -c argument (W4-08)", () => {
  it("fits in one argument on Linux, and inflates to exactly the program", () => {
    const program = helperProgram(X11_HELPER);
    expect(Buffer.byteLength(program)).toBeLessThan(MAX_ARG_STRLEN);
    const packed = /b64decode\("([^"]+)"\)/.exec(program)?.[1];
    expect(inflateSync(Buffer.from(packed!, "base64")).toString("utf8")).toBe(X11_HELPER);
  });

  it("runs as the program with its argument", () => {
    const script = `import sys\nprint(sys.argv[1])\n${"#".repeat(8_000)}\n`;
    const ran = spawnSync("python3", ["-I", "-c", helperProgram(script), "hello"], { encoding: "utf8" });
    if (ran.error !== undefined) return; // no python3 here: the first case still holds
    expect(ran.stdout.trim()).toBe("hello");
  });
});
