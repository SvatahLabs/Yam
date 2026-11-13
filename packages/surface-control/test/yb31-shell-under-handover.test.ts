/**
 * Under a handover, the operating system's shell is shared like any
 * application (YB-31; UAT 2's re-run of Yam 0.2.0, 2026-11-11).
 *
 * The handover's words, which the owner agreed to: "you may see everything
 * on your screen; click, type and press the system keys in any application;
 * … move, resize and close windows; … Yam's own windows, typing into
 * terminals, and anything switched off or denied stay out of reach". But
 * Spotlight, the Dock and Notification Center are the sensitive set's
 * "operating system shell" (design §10.2), which `*` never covers: under the
 * handover, screenshots masked the Dock (a 97 px strip), the menu bar's
 * ground and the desktop's widgets as not shared, a snapshot listed them as
 * "window (not shared)" with no application or id, and an agent on a display
 * had no way to open an application.
 *
 * Under a handover the shell is now seen, listed, clicked and typed into as
 * any application is, recorded as the handover's. Yam stays excluded, a
 * terminal stays outside `*` (masked, and asked about), and without a
 * handover the shell is asked about by name, as before.
 *
 * Shown failing on a5196c68 (agent-c-yb29-yb31.md): the screenshot's and the
 * snapshot's guard sets reach no window of the Dock, Spotlight or
 * Notification Center, and a click on the Dock and typing into Spotlight are
 * asked about.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AT, called, DOCK, handoverBroker, ITERM, keyboard, reached, reaches, SPOTLIGHT, TEXTEDIT } from "./fixtures/handover-display.js";

let yam: Awaited<ReturnType<typeof handoverBroker>>;
beforeAll(async () => {
  yam = await handoverBroker("yb31");
});
afterAll(async () => await yam.close());

const NOTIFICATION_CENTER = { executable: "/System/Library/CoreServices/NotificationCenter.app/Contents/MacOS/NotificationCenter", name: "NotificationCenter", bundle: "com.apple.notificationcenterui" };
const YAM_APP = { executable: "/Applications/Yam.app/Contents/MacOS/Yam", name: "Yam", bundle: "dev.svatah.yam" };

describe("the operating system's shell under a handover (YB-31)", () => {
  it("shows the Dock, Spotlight and Notification Center in a screenshot and a snapshot, and still masks the terminal", async () => {
    const done = await yam.watching();
    const agent = yam.harness();
    try {
      const opened = await yam.connect(agent);
      expect(opened.status, JSON.stringify(opened)).toBe("succeeded");
      called.length = 0;
      const { answer: shot, held } = await yam.call(agent, "screenshot", { session: opened.sessionId });
      expect(shot.status, JSON.stringify(shot)).toBe("succeeded");
      expect(held).toEqual([]);
      const { answer: snap } = await yam.call(agent, "snapshot", { session: opened.sessionId });
      expect(snap.status, JSON.stringify(snap)).toBe("succeeded");
      for (const guard of [reached("screenshotFrame")[0]?.guard, reached("displaySnapshot")[0]?.guard]) {
        expect(guard).toBeDefined();
        for (const shell of [DOCK, SPOTLIGHT, NOTIFICATION_CENTER]) expect(reaches(guard!, "view", shell), shell.name).toBe(true);
        expect(reaches(guard!, "view", TEXTEDIT)).toBe(true);
        // A terminal stays outside `*`: masked, and asked about by name (§10.2; YB-25).
        expect(reaches(guard!, "view", ITERM)).toBe(false);
      }
    } finally {
      await yam.goodbye(agent);
      done();
    }
  });

  it("clicks the Dock and types into Spotlight without asking, recorded as the handover's, and hands the driver a guard set that reaches them", async () => {
    const done = await yam.watching();
    const agent = yam.harness();
    try {
      const opened = await yam.connect(agent);
      called.length = 0;
      const before = (await yam.log()).length;
      const { answer: click, held: askedForClick } = await yam.call(agent, "input", { session: opened.sessionId, events: [{ type: "click", at: AT.dock }] });
      expect(askedForClick.map((one) => one.ask?.preview), "asked about").toEqual([]);
      expect(click.status, JSON.stringify(click)).toBe("succeeded");
      const clicked = reached("input")[0]?.guard;
      expect(reaches(clicked!, "pointer", DOCK)).toBe(true);
      const entry = (await yam.log()).slice(before).find((one) => one.kind === "input");
      expect(entry?.decisions).toEqual([expect.objectContaining({ permission: "input.pointer", target: "Dock", effect: "allow", scope: ["*"], handover: true })]);

      keyboard.at = 3;
      called.length = 0;
      const { answer: typed, held: askedForTyping } = await yam.call(agent, "input", { session: opened.sessionId, events: [{ type: "type", text: "TextEdit" }] });
      expect(askedForTyping.map((one) => one.ask?.preview), "asked about").toEqual([]);
      expect(typed.status, JSON.stringify(typed)).toBe("succeeded");
      expect(reaches(reached("input")[0]!.guard!, "keyboard", SPOTLIGHT)).toBe(true);
    } finally {
      keyboard.at = 0;
      await yam.goodbye(agent);
      done();
    }
  });

  it("still asks for a click on the terminal, and keeps Yam's own windows out of reach", async () => {
    const done = await yam.watching();
    const agent = yam.harness();
    try {
      const opened = await yam.connect(agent);
      called.length = 0;
      const { answer, held } = await yam.call(agent, "input", { session: opened.sessionId, events: [{ type: "click", at: AT.iTerm }] });
      expect(answer.status, JSON.stringify(answer)).toBe("refused");
      expect(reached("input")).toEqual([]);
      expect(held).toHaveLength(1);
      expect(held[0]!.ask?.sensitive).toEqual(["terminals"]);
      await yam.call(agent, "screenshot", { session: opened.sessionId });
      const guard = reached("screenshotFrame")[0]!.guard!;
      // Yam, by identity whatever a scope names (W2-39): never in the shell's names.
      expect([...(guard.view.names ?? [])].some((one) => one.includes("yam"))).toBe(false);
      expect(reaches({ ...guard, excluded: { ...guard.excluded, executables: [YAM_APP.executable] } }, "view", YAM_APP)).toBe(false);
    } finally {
      await yam.goodbye(agent);
      done();
    }
  });
});

describe("the operating system's shell without a handover (YB-31)", () => {
  it("is still the sensitive set: `*` from the person shows it nowhere, and a click on the Dock is asked about", async () => {
    const done = await yam.watching();
    const agent = yam.harness();
    try {
      for (const permission of ["screen.view", "input.pointer", "input.keyboard"]) await yam.grant({ permission, scope: ["*"], agent: "*" });
      const opened = await yam.connect(agent, false);
      expect(opened.status, JSON.stringify(opened)).toBe("succeeded");
      called.length = 0;
      await yam.call(agent, "screenshot", { session: opened.sessionId });
      const guard = reached("screenshotFrame")[0]!.guard!;
      expect(reaches(guard, "view", TEXTEDIT)).toBe(true);
      for (const shell of [DOCK, SPOTLIGHT, NOTIFICATION_CENTER]) expect(reaches(guard, "view", shell), shell.name).toBe(false);
      const { answer, held } = await yam.call(agent, "input", { session: opened.sessionId, events: [{ type: "click", at: AT.dock }] });
      expect(answer.status, JSON.stringify(answer)).toBe("refused");
      expect(reached("input")).toEqual([]);
      expect(held).toHaveLength(1);
      expect(held[0]!.ask?.sensitive).toEqual(["operating system shell"]);
    } finally {
      await yam.goodbye(agent);
      done();
    }
  });
});
