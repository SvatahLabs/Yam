/**
 * W5-173 (p2b, the macOS guest): the cockpit broke a rule's path inside its
 * names, "exe:/applications/textedi" over "t.app/contents/macos/text". The
 * watch broke its lines between words only (W5-154), and left a word wider
 * than the terminal whole: the terminal then broke it at its edge, inside a
 * name, as it did "in T" / "erminal" before W5-154. A path wider than the
 * line now breaks after a "/" (or "\\"), or before an "@", and inside a name
 * only when the name is wider than the line.
 */
import { describe, expect, it } from "vitest";
import { fitLine } from "../src/commands/access.js";

const PATH = "exe:/applications/textedit.app/contents/macos/textedit";

describe("the watch breaks a path where its names part (W5-173)", () => {
  it("never writes a line wider than the terminal, and breaks a path after a /", () => {
    const lines = fitLine(`  cursor asks to move and click your pointer in ${PATH}`, 40, 4);
    for (const line of lines) expect(line.length, lines.join("\n")).toBeLessThanOrEqual(40);
    expect(lines).toEqual(["  cursor asks to move and click your", "    pointer in", "    exe:/applications/textedit.app/", "    contents/macos/textedit"]);
  });

  it("breaks an address before its @ and a Windows path after a \\", () => {
    expect(fitLine("open https://good.example@evil.example/collect", 24)).toEqual(["open", "https://good.example", "@evil.example/collect"]);
    expect(fitLine("exe:C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe", 30)).toEqual(["exe:C:\\Windows\\System32\\", "WindowsPowerShell\\v1.0\\", "powershell.exe"]);
  });

  it("breaks inside a name only when the name is wider than the line", () => {
    const lines = fitLine("/opt/a-name-wider-than-the-whole-of-its-line-by-far", 24);
    for (const line of lines) expect(line.length).toBeLessThanOrEqual(24);
    expect(lines).toEqual(["/opt/", "a-name-wider-than-the-wh", "ole-of-its-line-by-far"]);
    expect(lines.join("")).toBe("/opt/a-name-wider-than-the-whole-of-its-line-by-far");
  });
});
