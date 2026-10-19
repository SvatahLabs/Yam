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

  it("draws Linux's row in the fixtures as the doctor names it", () => {
    expect(LINUX.platform).toBe("linux");
    expect(LINUX.rows.map((one) => [one.check, one.permission, one.enables])).toEqual(
      ROWS.filter((one) => one.check.startsWith("atspi/") || one.check.startsWith("display/")).map((one) => [one.check, one.permission, one.enables]),
    );
  });
});
