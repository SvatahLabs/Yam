/**
 * What the person's views are told a batch used, in the names the request
 * used (W5-1420): the chip said "vgc is using chrome", by the name the OS
 * keeps for the process, while the request and the audit's decision named the
 * same application "Chrome". The outcomes name an application as the driver
 * does; the broker says it as the batch's judged applications are said.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { nameAsSaid, namesAsSaid } from "../src/access-point.js";
import { judgeApplications } from "../src/display-access.js";

const server = readFileSync(join(import.meta.dirname, "..", "src", "server.ts"), "utf8");

describe("a batch's applications are told to the person's views by the names the request used (W5-1420)", () => {
  it("says each application the driver names as the person's name for it, the desktop as 'the desktop'", () => {
    const yam = { isYam: () => false, learnRunning: () => undefined } as never;
    const plan = {
      display: "primary",
      applications: [
        { pid: 1, executable: "/opt/google/chrome/chrome", name: "chrome" },
        { pid: 2, executable: "/usr/bin/gedit", name: "gedit" },
        { pid: 3, executable: "/usr/bin/gjs-console", name: "gjs-console", desktop: true },
      ],
      events: [],
    };
    const apps = judgeApplications(plan as never, yam, [], "linux");
    expect(namesAsSaid(plan as never, apps)).toEqual({ chrome: "Chrome", "gjs-console": "the desktop" });
  });
  it("says an application the plan does not list by the platform's table (W5-1483)", () => {
    // The plan named only gedit, and the click landed in Chrome: the chip said "vgc is using chrome".
    const named = { gedit: "Text Editor" };
    expect(nameAsSaid("chrome", named, "linux")).toBe("Chrome");
    expect(nameAsSaid("gedit", named, "linux")).toBe("Text Editor");
    expect(nameAsSaid("chrome", undefined, "linux")).toBe("Chrome");
    expect(nameAsSaid("chrome.exe", undefined, "win32")).toBe("Chrome");
    expect(nameAsSaid("Google Chrome", undefined, "darwin")).toBe("Chrome");
    // One the table does not know passes as the driver named it.
    expect(nameAsSaid("frobnicator", undefined, "linux")).toBe("frobnicator");
    expect(nameAsSaid("Frobnicator", undefined, "darwin")).toBe("Frobnicator");
  });
  it("is what input.dispatched's applications carry", () => {
    expect(server).toMatch(/nameAsSaid\(one\.application!, admitted\.named, options\.platform \?\? process\.platform\)/);
  });
});
