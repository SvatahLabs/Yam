/**
 * The doctor's rows against a broker no app holds (D4, RC-2, YB-11).
 *
 * The owner's run: iTerm ran `yam surface doctor` against a broker macOS held
 * Yam's own screen helper to. The doctor kept Automation, which only it asks,
 * in its own iTerm process, but labelled it with the broker's holder, so it
 * said "allowed" and "refused" for one helper. And a find-and-replace of the
 * program's name rewrote inside a path: "iTerm (`/Applications/iTerm.app`)"
 * became "(`/Applications/Yam's own screen helper (osascript).app`)".
 */
import { describe, expect, it } from "vitest";
import { MACOS_HELPER_WORDS } from "@svatah/yam-contract";
import { accessOsRows, asTheBrokerSees, doctorLines, type SurfaceCheck } from "../src/commands/surface-doctor.js";

const ITERM = { program: "iTerm", path: "/Applications/iTerm.app", isYam: false };
const HELPER = { program: "osascript", path: "/usr/bin/osascript", isYam: false };
const ITERM_NAMED = "iTerm (`/Applications/iTerm.app`)";

/** What the doctor measured in iTerm: Accessibility refused there, Automation as each case gives it. */
function measuredInITerm(automation: SurfaceCheck): SurfaceCheck[] {
  return [
    {
      adapter: "ax",
      name: "accessibility",
      ok: false,
      holder: ITERM,
      detail: "not granted",
      fix: `macOS attaches Accessibility to ${ITERM_NAMED}. Open System Settings → Privacy & Security → Accessibility, switch it on for iTerm, and restart it — macOS does not re-read the setting for a process that is already running.`,
    },
    automation,
    {
      adapter: "ax",
      name: "screen-recording",
      ok: false,
      advisory: true,
      holder: ITERM,
      detail: `not granted to ${ITERM_NAMED}, the app at /Applications/iTerm.app`,
      fix: `Screenshots come from \`screencapture\`, which needs Screen Recording, one macOS attaches to ${ITERM_NAMED} rather than to Yam.`,
    },
    { adapter: "display", name: "reachable", ok: false, detail: "macOS holds iTerm to the permissions below, not Yam." },
    { adapter: "display", name: "holder", ok: false, holder: ITERM, detail: "macOS holds iTerm to the permissions below, not Yam: its permissions would let every program it starts point, type and see the screen, so Yam refuses computer control here." },
  ];
}

const GRANTED_HERE: SurfaceCheck = { adapter: "ax", name: "automation", ok: true, state: "granted", holder: ITERM, detail: "System Events: granted", fix: "The Accessibility permission is granted." };
const REFUSED_HERE: SurfaceCheck = {
  adapter: "ax",
  name: "automation",
  ok: false,
  state: "denied",
  holder: ITERM,
  detail: "System Events: denied — not allowed assistive access. (-25211)",
  fix: `The Accessibility permission was refused for ${ITERM_NAMED}. macOS shows that prompt once per application and will not show it again, so this cannot be re-asked: open System Settings → Privacy & Security → Accessibility, switch it on for iTerm, and restart it.`,
};

/** The broker's rows, measured in its own process, where macOS holds the helper: what Access reads. */
const helperBroker = {
  rows: accessOsRows([
    { adapter: "ax", name: "accessibility", ok: false, detail: "not granted", holder: HELPER, fix: "Open the Yam app and use computer control from it." },
    { adapter: "ax", name: "screen-recording", ok: false, detail: "not granted", holder: HELPER, fix: "Open the Yam app and use computer control from it." },
    { adapter: "display", name: "holder", ok: false, detail: "No app holds this copy of Yam.", holder: HELPER, fix: "Open the Yam app and use computer control from it." },
  ]),
  startedBy: "@svatah/yam 0.2.0",
  pid: 4242,
};

const PERMISSIONS = new Set(["ax/accessibility", "ax/automation", "ax/screen-recording"]);

describe("the doctor labels only the rows the broker measured (D4, YB-11)", () => {
  for (const [said, automation] of [["granted", GRANTED_HERE], ["refused", REFUSED_HERE]] as const) {
    it(`never says "allowed" and "refused" for one helper, with Automation ${said} in this terminal`, () => {
      const seen = asTheBrokerSees(measuredInITerm(automation), helperBroker);
      // Per holder, a macOS permission is allowed or refused, never both.
      const byHolder = new Map<string, Set<string>>();
      for (const row of accessOsRows(seen).filter((one) => PERMISSIONS.has(one.check))) {
        const states = byHolder.get(row.holder?.program ?? "") ?? new Set<string>();
        states.add(row.state);
        byHolder.set(row.holder?.program ?? "", states);
      }
      for (const [holder, states] of byHolder) expect(states.has("granted") && states.has("denied"), `${holder}: ${[...states].join(", ")}`).toBe(false);
      // Automation is this terminal's: its own holder, and said where it was measured.
      const measuredHere = seen.find((one) => one.adapter === "ax" && one.name === "automation")!;
      expect(measuredHere.holder).toEqual(ITERM);
      expect(measuredHere.detail).toContain("measured in this terminal, iTerm");
      // The rows the broker measured are the broker's, held by the helper.
      expect(seen.find((one) => one.adapter === "ax" && one.name === "accessibility")?.holder).toEqual(HELPER);
    });
  }

  it("never rewrites inside a path, in a row or a line", () => {
    const seen = asTheBrokerSees(measuredInITerm(REFUSED_HERE), helperBroker);
    const said = [JSON.stringify(seen), ...doctorLines(seen, 120), ...doctorLines(seen, undefined)].join("\n");
    expect(said).not.toContain("/Applications/Yam's own screen helper");
    expect(said).not.toContain("(`Yam's own screen helper");
    // This terminal's path is said whole where it is still this terminal's.
    expect(said).toContain(ITERM_NAMED);
    // A sentence of iTerm's, said of the helper: the name and its path go together, the bare path stays a path.
    const recording = seen.find((one) => one.adapter === "ax" && one.name === "screen-recording")!;
    expect(recording.detail).toBe(`not granted to ${MACOS_HELPER_WORDS}, the app at /Applications/iTerm.app`);
  });

  it("names the broker's holder with its own path where it has one", () => {
    const TERMINAL = { program: "Terminal", path: "/System/Applications/Utilities/Terminal.app", isYam: false };
    const terminalBroker = {
      rows: accessOsRows([
        { adapter: "ax", name: "screen-recording", ok: false, detail: "not granted", holder: TERMINAL },
        { adapter: "display", name: "holder", ok: false, detail: "macOS holds Terminal", holder: TERMINAL },
      ]),
      startedBy: "@svatah/yam 0.2.0",
      pid: 77,
    };
    const recording = asTheBrokerSees(measuredInITerm(GRANTED_HERE), terminalBroker).find((one) => one.adapter === "ax" && one.name === "screen-recording")!;
    expect(recording.detail).toBe("not granted to Terminal (`/System/Applications/Utilities/Terminal.app`), the app at /Applications/iTerm.app");
  });
});
