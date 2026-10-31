/**
 * This computer's permissions are named in a person's words, on every
 * operating system (W2U-65, EX-04).
 *
 * Access → "This computer's permissions" draws each row's name as the broker
 * sends it, and the broker sends the doctor's (`yam surface doctor`;
 * `PERMISSION_ROWS` in `surface-doctor.ts`, PA-12). On Linux that name was "AT-SPI
 * accessibility bus" — an adapter's name and the bus it talks over, which the
 * words check names — and no fixture drew a Linux row, so no pass read it. The
 * rows are read here from where they are written, every platform's at once,
 * and the fixture the passes draw Linux's from (`access-os-linux.json`) is held
 * to them, so a row renamed in one place and not the other is a failure, not a
 * fixture that keeps the old name.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { wordsFindings } from "@svatah/yam-screens";
import { fromRoot } from "../src/repo.js";

const DOCTOR = readFileSync(fromRoot("packages/cli/src/commands/surface-doctor.ts"), "utf8");
const BLOCK = DOCTOR.slice(DOCTOR.indexOf("const PERMISSION_ROWS"), DOCTOR.indexOf("};", DOCTOR.indexOf("const PERMISSION_ROWS")));

/** Each row the doctor can name: its check, the name drawn, and what it lets Yam do. */
const ROWS = [...BLOCK.matchAll(/"([a-z]+\/[a-z-]+)":\s*\{\s*permission:\s*"([^"]+)",\s*enables:\s*\[([^\]]*)\]/g)].map((one) => ({
  check: one[1]!,
  permission: one[2]!,
  enables: [...one[3]!.matchAll(/"([^"]+)"/g)].map((said) => said[1]!),
}));

/** The display rows only macOS's doctor gives (CA-D02): its block's section after "The whole screen on macOS". */
const MACOS_SECTION = BLOCK.indexOf("The whole screen on macOS");
const MACOS_ONLY = new Set(MACOS_SECTION < 0 ? [] : [...BLOCK.slice(MACOS_SECTION).matchAll(/"(display\/[a-z-]+)":/g)].map((one) => one[1]!));

const LINUX = JSON.parse(readFileSync(fromRoot("packages/screens/test/fixtures/access-os-linux.json"), "utf8")) as {
  platform: string;
  rows: Array<{ permission: string; check: string; enables: string[] }>;
};

describe("this computer's permissions, in words (W2U-65)", () => {
  it("reads every platform's rows, or it is checking nothing", () => {
    expect(ROWS.map((one) => one.check.split("/")[0])).toEqual(expect.arrayContaining(["ax", "uia", "atspi", "display"]));
  });

  it("names each one, and what it lets Yam do, in words the words check passes", () => {
    const found = ROWS.flatMap((row) => [row.permission, ...row.enables].flatMap((said) => wordsFindings(said).map((one) => `${row.check}: ${one.rule} "${one.match}" in "${said}"`)));
    expect(found).toEqual([]);
  });

  /*
   * W4-66: the owner named macOS's own two rows on 2026-10-30 ("Computer
   * control" and "Typing", the names wave 4's fixer proposed). The design's
   * readiness table (§13.6) is where a row's name is decided, so it says them
   * as the doctor draws them, or a rename in one is a change nobody decided.
   */
  it("names macOS's own rows in the design's readiness table as the doctor draws them (W4-66)", () => {
    const design = readFileSync(fromRoot("docs/spec/computer-control/design.md"), "utf8");
    const section = design.slice(design.indexOf("### 13.6 Readiness rows"), design.indexOf("## 14."));
    const macos = section.split("\n").find((line) => line.startsWith("| macOS |")) ?? "";
    const named = (check: string): string => ROWS.find((one) => one.check === check)?.permission ?? `(no ${check})`;
    expect([named("display/holder"), named("display/secure-input")]).toEqual(["Computer control", "Typing"]);
    expect(macos).toContain(`"${named("display/holder")}"`);
    expect(macos).toContain(`"${named("display/secure-input")}"`);
  });

  it("draws Linux's row in the fixtures as the doctor names it", () => {
    expect(LINUX.platform).toBe("linux");
    // macOS's screen rows are found, or Linux's would be every display row.
    expect([...MACOS_ONLY]).toEqual(expect.arrayContaining(["display/holder", "display/input-monitoring"]));
    expect(LINUX.rows.map((one) => [one.check, one.permission, one.enables])).toEqual(
      ROWS.filter((one) => one.check.startsWith("atspi/") || (one.check.startsWith("display/") && !MACOS_ONLY.has(one.check))).map((one) => [one.check, one.permission, one.enables]),
    );
  });
});
