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
 * Yam 0.2.13 ("Narrow: settings + passwords"): `*` covers terminals and the
 * shell too, so a terminal is seen and clicked under a handover, and `*` from
 * the person shows the Dock and Spotlight without one. What stays outside
 * `*` is the ask set (settings and passwords) and Notification Center by
 * name; the cases that held the terminal or the Dock out hold those out
 * instead, each with a twin for what changed.
 *
 * Shown failing on a5196c68 (agent-c-yb29-yb31.md): the screenshot's and the
 * snapshot's guard sets reach no window of the Dock, Spotlight or
 * Notification Center, and a click on the Dock and typing into Spotlight are
 * asked about.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AT, called, DOCK, handoverBroker, ITERM, keyboard, reached, reaches, scene, SPOTLIGHT, TEXTEDIT } from "./fixtures/handover-display.js";

let yam: Awaited<ReturnType<typeof handoverBroker>>;
beforeAll(async () => {
  yam = await handoverBroker("yb31");
});
afterAll(async () => await yam.close());

const NOTIFICATION_CENTER = { executable: "/System/Library/CoreServices/NotificationCenter.app/Contents/MacOS/NotificationCenter", name: "NotificationCenter", bundle: "com.apple.notificationcenterui" };
const YAM_APP = { executable: "/Applications/Yam.app/Contents/MacOS/Yam", name: "Yam", bundle: "com.svatah.yam" };
/** 1Password, in the ask set (Yam 0.2.13): what a handover and `*` still leave out. */
const ONEPASSWORD = { pid: 600, start: "t600", executable: "/Applications/1Password.app/Contents/MacOS/1Password", name: "1Password", bundle: "com.1password.1password", ancestors: ["600@t600", "1@t1"] };
/** The screen with one application put where iTerm2 (1) or the Dock (2) was, for a test; `restore` puts the Mac's four back. */
const MAC = [TEXTEDIT, ITERM, DOCK, SPOTLIGHT];
const putAt = (index: number, application: (typeof MAC)[number] | typeof ONEPASSWORD | { pid: number; start: string; executable: string; name: string; bundle: string; ancestors: string[] }): void => {
  scene.applications = MAC.map((one, at) => (at === index ? application : one));
};
const restore = (): void => {
  scene.applications = MAC;
};

describe("the operating system's shell under a handover (YB-31)", () => {
  it("shows the Dock, Spotlight and Notification Center in a screenshot and a snapshot, and still masks a password manager", async () => {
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
        // The ask set stays outside `*`: masked, and asked about by name (§10.2; 0.2.13).
        expect(reaches(guard!, "view", ONEPASSWORD)).toBe(false);
        // Yam 0.2.13: a handover covers a terminal now, so it is shown, not masked.
        expect(reaches(guard!, "view", ITERM)).toBe(true);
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

  it("still asks for a click on a password manager, and keeps Yam's own windows out of reach", async () => {
    const done = await yam.watching();
    const agent = yam.harness();
    // Yam 0.2.13: the ask set is what a handover leaves asked; 1Password stands where iTerm2 was.
    putAt(1, ONEPASSWORD);
    try {
      const opened = await yam.connect(agent);
      called.length = 0;
      const { answer, held } = await yam.call(agent, "input", { session: opened.sessionId, events: [{ type: "click", at: AT.iTerm }] });
      expect(answer.status, JSON.stringify(answer)).toBe("refused");
      expect(reached("input")).toEqual([]);
      expect(held).toHaveLength(1);
      expect(held[0]!.ask?.sensitive).toEqual(["credentials"]);
      await yam.call(agent, "screenshot", { session: opened.sessionId });
      const guard = reached("screenshotFrame")[0]!.guard!;
      // Yam, by identity whatever a scope names (W2-39): never in the shell's names.
      expect([...(guard.view.names ?? [])].some((one) => one.includes("yam"))).toBe(false);
      expect(reaches({ ...guard, excluded: { ...guard.excluded, executables: [YAM_APP.executable] } }, "view", YAM_APP)).toBe(false);
    } finally {
      restore();
      await yam.goodbye(agent);
      done();
    }
  });

  // Yam 0.2.13 ("Narrow: settings + passwords"): a handover covers a terminal, so a click on it is sent with no ask.
  it("clicks the terminal without asking since 0.2.13, recorded as the handover's", async () => {
    const done = await yam.watching();
    const agent = yam.harness();
    try {
      const opened = await yam.connect(agent);
      called.length = 0;
      const { answer, held } = await yam.call(agent, "input", { session: opened.sessionId, events: [{ type: "click", at: AT.iTerm }] });
      expect(held.map((one) => one.ask?.preview), "asked about").toEqual([]);
      expect(answer.status, JSON.stringify(answer)).toBe("succeeded");
      expect(reaches(reached("input")[0]!.guard!, "pointer", ITERM)).toBe(true);
    } finally {
      await yam.goodbye(agent);
      done();
    }
  });
});

describe("the operating system's shell without a handover (YB-31)", () => {
  it("keeps Notification Center outside `*` by name: `*` from the person does not show it, and an act on a banner waits for it, asking nothing (W5-571)", async () => {
    const done = await yam.watching();
    const agent = yam.harness();
    // Yam 0.2.13: of the shell, only Notification Center stays outside `*` (its banners carry one-time codes; W5-571); it stands where the Dock was.
    putAt(2, { pid: 700, start: "t700", ...NOTIFICATION_CENTER, ancestors: ["700@t700", "1@t1"] });
    try {
      for (const permission of ["screen.view", "input.pointer", "input.keyboard"]) await yam.grant({ permission, scope: ["*"], agent: "*" });
      const opened = await yam.connect(agent, false);
      expect(opened.status, JSON.stringify(opened)).toBe("succeeded");
      called.length = 0;
      await yam.call(agent, "screenshot", { session: opened.sessionId });
      const guard = reached("screenshotFrame")[0]!.guard!;
      expect(reaches(guard, "view", TEXTEDIT)).toBe(true);
      expect(reaches(guard, "view", NOTIFICATION_CENTER)).toBe(false);
      expect(reaches(guard, "view", ONEPASSWORD)).toBe(false);
      // A click on a banner is not asked about: it waits for the banner to go, within the call's time (here none), and nothing is sent.
      const { answer, held } = await yam.call(agent, "input", { session: opened.sessionId, events: [{ type: "click", at: AT.dock }], deadlineMs: 1 });
      expect(answer.status, JSON.stringify(answer)).toBe("refused");
      expect(answer.error?.code).toBe("CONTROL_BUSY");
      expect(answer.error?.details?.kind).toBe("notification");
      expect(reached("input")).toEqual([]);
      expect(held).toEqual([]);
    } finally {
      restore();
      await yam.goodbye(agent);
      done();
    }
  });

  it("still asks about a password manager without a handover, under `*` from the person", async () => {
    const done = await yam.watching();
    const agent = yam.harness();
    putAt(1, ONEPASSWORD);
    try {
      for (const permission of ["screen.view", "input.pointer", "input.keyboard"]) await yam.grant({ permission, scope: ["*"], agent: "*" });
      const opened = await yam.connect(agent, false);
      expect(opened.status, JSON.stringify(opened)).toBe("succeeded");
      called.length = 0;
      const { answer, held } = await yam.call(agent, "input", { session: opened.sessionId, events: [{ type: "click", at: AT.iTerm }] });
      expect(answer.status, JSON.stringify(answer)).toBe("refused");
      expect(reached("input")).toEqual([]);
      expect(held).toHaveLength(1);
      expect(held[0]!.ask?.sensitive).toEqual(["credentials"]);
    } finally {
      restore();
      await yam.goodbye(agent);
      done();
    }
  });

  // Yam 0.2.13 ("Narrow: settings + passwords"): `*` from the person covers the Dock and Spotlight without a handover now.
  it("is covered by `*` from the person since 0.2.13, but for Notification Center: the Dock and Spotlight are shown, and a click on the Dock is sent", async () => {
    const done = await yam.watching();
    const agent = yam.harness();
    try {
      for (const permission of ["screen.view", "input.pointer", "input.keyboard"]) await yam.grant({ permission, scope: ["*"], agent: "*" });
      const opened = await yam.connect(agent, false);
      expect(opened.status, JSON.stringify(opened)).toBe("succeeded");
      called.length = 0;
      await yam.call(agent, "screenshot", { session: opened.sessionId });
      const guard = reached("screenshotFrame")[0]!.guard!;
      for (const shell of [DOCK, SPOTLIGHT]) expect(reaches(guard, "view", shell), shell.name).toBe(true);
      expect(reaches(guard, "view", NOTIFICATION_CENTER)).toBe(false);
      const { answer, held } = await yam.call(agent, "input", { session: opened.sessionId, events: [{ type: "click", at: AT.dock }] });
      expect(held.map((one) => one.ask?.preview), "asked about").toEqual([]);
      expect(answer.status, JSON.stringify(answer)).toBe("succeeded");
      expect(reached("input")).toHaveLength(1);
    } finally {
      await yam.goodbye(agent);
      done();
    }
  });
});
