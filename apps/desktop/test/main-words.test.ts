/**
 * The words the main process draws itself: a window's title and a native
 * dialog (W2U-62, EX-04, EX-06).
 *
 * No pass reads them — the fixture pass and the packaged pass read the
 * renderer's page, and these are drawn by the operating system — so the small
 * window was titled "Yam · access" for a screen every other place calls
 * Access, and the dialog that asks whether to run a project's code named the
 * project by its full path ("/Users/…/checkout has code under steps/"). They
 * live in `src/main/words.ts`, without Electron; this holds them to the words
 * check and to the rail's names, and holds `index.ts` to drawing them.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { RAIL, wordsFindings } from "@svatah/yam-screens";
import { SMALL_WINDOW_TITLE, initFailure, listedCode, trustQuestion } from "../src/main/words.js";

const main = readFileSync(join(import.meta.dirname, "..", "src", "main", "index.ts"), "utf8");
const findings = (...said: string[]): string[] => said.flatMap((one) => wordsFindings(one).map((found) => `${found.rule} "${found.match}" in "${one}"`));

describe("the words the main process draws (W2U-62)", () => {
  it("titles the small window with the name the rail gives the screen it shows", () => {
    const access = RAIL.find((one) => one.screen === "access")?.label;
    expect(access).toBe("Access");
    expect(SMALL_WINDOW_TITLE.split(" · ").at(-1)).toBe(access);
    expect(findings(SMALL_WINDOW_TITLE)).toEqual([]);
  });

  it("asks whether to run a project's code about the project, not its path", () => {
    const code = ["steps/pay.ts", "steps/login.ts", "playwright.config.ts", "steps/cart.ts"];
    for (const root of ["/Users/person/Projects/checkout", "/home/person/projects/checkout", "C:\\Users\\person\\checkout"]) {
      const asked = trustQuestion(root, code);
      // The project's own files are listed as they are, as an ask's scope is: theirs, not Yam's words.
      expect(asked.detail).toContain(listedCode(code));
      expect(findings(asked.message, asked.detail.split(listedCode(code)).join(" … "), ...asked.buttons), root).toEqual([]);
      expect(asked.detail, root).toContain("checkout");
      // What would run is said as it is: the files, never a sentence about them.
      expect(asked.detail).toContain("steps/pay.ts");
    }
  });

  it("says a folder could not be made a project by its name, and what the command line said", () => {
    for (const root of ["/Users/person/Projects/checkout", "C:\\Users\\person\\checkout"]) {
      const failed = initFailure(root, "");
      expect(findings(failed.message, failed.detail), root).toEqual([]);
      expect(failed.detail, root).toContain("“checkout”");
      expect(failed.detail, root).not.toContain("person");
    }
    expect(initFailure("/a/checkout", "No space left on device.").detail).toMatch(/could not\. No space left on device\.$/);
  });

  it("is what index.ts draws, not a copy of it", () => {
    expect(main).toContain("title: SMALL_WINDOW_TITLE");
    expect(main).toContain("trustQuestion(");
    expect(main).toContain("initFailure(");
    expect(main).not.toMatch(/detail:\s*\n?\s*`\$\{root\}/);
  });
});
