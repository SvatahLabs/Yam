/**
 * Under a handover, Ubuntu's desktop is the operating system's shell (YB-35;
 * the owner, 2026-11-26, option A; release-0.2.2.md §1.1).
 *
 * The 0.2.1 run on Ubuntu 24.04.5 GNOME (X11), under a handover with xterm in
 * front: every screenshot was masked whole. The desktop there is the
 * full-screen window of the Desktop Icons extension, `gjs` running
 * `ding@rastersoft.com/app/ding.js`, and `gjs` runs whatever script it is
 * handed, so it was a program that runs code, which `*` never covers, and
 * which the handover's shell names did not name.
 *
 * Now the decision point knows it by its script: "Desktop Icons", in the
 * shell's category, still said as "the desktop", never judged a terminal. A
 * handover reaches it as it reaches GNOME Shell (YB-31); without one it is
 * asked about by name; and every other `gjs` script stays a program that runs
 * code, outside `*` and the handover alike.
 *
 * Yam 0.2.13 ("Narrow: settings + passwords"): `*` and a handover cover
 * terminals, programs that run code and the shell now, so xterm, another
 * `gjs` script and the desktop are shown and driven under either. What stays
 * outside both is the ask set (settings and passwords): the cases that held
 * the terminal or another script out hold a password manager out instead,
 * each with a twin for what changed.
 *
 * Shown failing on b9dfa979: the screenshot's guard reached no Desktop Icons
 * window, and a click on the desktop was asked about as "runs code".
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { InputPlan } from "@svatah/yam-surface";
import { batchChecks, judgeApplications, THE_DESKTOP } from "../src/display-access.js";
import { called, handoverBroker, keyboard, reached, reaches, scene } from "./fixtures/handover-display.js";

const GEDIT = { pid: 200, start: "t200", executable: "/usr/bin/gedit", name: "gedit", ancestors: ["200@t200", "1@t1"] };
const XTERM = { pid: 300, start: "t300", executable: "/usr/bin/xterm", name: "xterm", ancestors: ["300@t300", "1@t1"] };
const DING_SCRIPT = "/usr/share/gnome-shell/extensions/ding@rastersoft.com/app/ding.js";
/** The desktop, as the X11 driver identifies it: `gjs` by /proc, the script by its command line, and the window's own type. */
const DING = { pid: 400, start: "t400", executable: "/usr/bin/gjs-console", name: "gjs", script: DING_SCRIPT, ancestors: ["400@t400", "1@t1"], desktop: true as const };
/**
 * Another script `gjs` runs, what any program could hand it, under a name
 * that ends as the desktop's file does. By `/usr/bin/gjs`, which runs code by
 * its name alone: on the guest `gjs-console` is so by its identity, which the
 * broker reads from what runs on the computer it is on.
 */
const OTHER_GJS = { pid: 500, start: "t500", executable: "/usr/bin/gjs", name: "gjs", script: "/home/person/tools/ding.js", ancestors: ["500@t500", "1@t1"] };
const GNOME_SHELL = { pid: 600, start: "t600", executable: "/usr/bin/gnome-shell", name: "gnome-shell", ancestors: ["600@t600", "1@t1"] };
/** A password manager, in the ask set (Yam 0.2.13): what `*` and a handover still leave out. */
const KEEPASSXC = { pid: 700, start: "t700", executable: "/usr/bin/keepassxc", name: "keepassxc", ancestors: ["700@t700", "1@t1"] };
const DESKTOP = [GEDIT, XTERM, DING, OTHER_GJS, GNOME_SHELL];
const AT = { gedit: { x: 100, y: 100 }, xterm: { x: 400, y: 100 }, desktop: { x: 700, y: 100 }, otherGjs: { x: 1000, y: 100 } } as const;

let yam: Awaited<ReturnType<typeof handoverBroker>>;
beforeAll(async () => {
  yam = await handoverBroker("yb35", { platform: "linux", applications: DESKTOP });
});
afterAll(async () => await yam.close());

describe("GNOME's Desktop Icons window under a handover (YB-35)", () => {
  it("is shown in a screenshot, while a password manager stays masked", async () => {
    const done = await yam.watching();
    const agent = yam.harness();
    try {
      const opened = await yam.connect(agent);
      expect(opened.status, JSON.stringify(opened)).toBe("succeeded");
      called.length = 0;
      const { answer: shot, held } = await yam.call(agent, "screenshot", { session: opened.sessionId });
      expect(shot.status, JSON.stringify(shot)).toBe("succeeded");
      expect(held).toEqual([]);
      const guard = reached("screenshotFrame")[0]?.guard;
      expect(guard).toBeDefined();
      expect({
        desktop: reaches(guard!, "view", DING),
        shell: reaches(guard!, "view", GNOME_SHELL),
        gedit: reaches(guard!, "view", GEDIT),
        // Yam 0.2.13: the ask set is what the handover's `*` leaves masked.
        passwords: reaches(guard!, "view", KEEPASSXC),
        // No name the guard gives reaches another script: `*` alone does (twin below).
        otherGjsByName: reaches({ ...guard!, view: { ...guard!.view, all: false } }, "view", OTHER_GJS),
      }).toEqual({ desktop: true, shell: true, gedit: true, passwords: false, otherGjsByName: false });
      // By the script's name alone: no grant names `gjs`, which would reach every script.
      expect([...(guard!.view.names ?? [])]).not.toContain("gjs");
      expect([...(guard!.view.names ?? [])]).not.toContain("gjs-console");
    } finally {
      await yam.goodbye(agent);
      done();
    }
  });

  it("is clicked and typed into without asking, recorded as Desktop Icons, and typing there is not typing into a terminal", async () => {
    const done = await yam.watching();
    const agent = yam.harness();
    try {
      const opened = await yam.connect(agent);
      called.length = 0;
      const before = (await yam.log()).length;
      const { answer: click, held: askedForClick } = await yam.call(agent, "input", { session: opened.sessionId, events: [{ type: "click", at: AT.desktop }] });
      expect(askedForClick.map((one) => one.ask?.preview), "asked about").toEqual([]);
      expect(click.status, JSON.stringify(click)).toBe("succeeded");
      expect(reaches(reached("input")[0]!.guard!, "pointer", DING)).toBe(true);
      const entry = (await yam.log()).slice(before).find((one) => one.kind === "input");
      expect(entry?.decisions).toEqual([expect.objectContaining({ permission: "input.pointer", target: "Desktop Icons", effect: "allow", handover: true })]);

      keyboard.at = 2;
      called.length = 0;
      const { answer: typed, held: askedForTyping } = await yam.call(agent, "input", { session: opened.sessionId, events: [{ type: "type", text: "notes" }] });
      expect(askedForTyping.map((one) => one.ask?.preview), "asked about").toEqual([]);
      expect(typed.status, JSON.stringify(typed)).toBe("succeeded");
      expect(reaches(reached("input")[0]!.guard!, "keyboard", DING)).toBe(true);
    } finally {
      keyboard.at = 0;
      await yam.goodbye(agent);
      done();
    }
  });

  // Yam 0.2.13 ("Narrow: settings + passwords"): the handover's `*` covers terminals and programs that run code, so xterm and another gjs script are shown.
  it("shows the terminal and every other gjs script too, since 0.2.13", async () => {
    const done = await yam.watching();
    const agent = yam.harness();
    try {
      const opened = await yam.connect(agent);
      called.length = 0;
      await yam.call(agent, "screenshot", { session: opened.sessionId });
      const guard = reached("screenshotFrame")[0]!.guard!;
      expect({ xterm: reaches(guard, "view", XTERM), otherGjs: reaches(guard, "view", OTHER_GJS) }).toEqual({ xterm: true, otherGjs: true });
    } finally {
      await yam.goodbye(agent);
      done();
    }
  });

  it("leaves a password manager asked about under the handover: typing into one is asked about", async () => {
    const done = await yam.watching();
    const agent = yam.harness();
    // Yam 0.2.13: the ask set is what the handover leaves asked; KeePassXC stands where the other gjs script was.
    scene.applications = DESKTOP.map((one) => (one === OTHER_GJS ? KEEPASSXC : one));
    try {
      const opened = await yam.connect(agent);
      keyboard.at = 3;
      called.length = 0;
      const { answer, held } = await yam.call(agent, "input", { session: opened.sessionId, events: [{ type: "type", text: "rm -rf" }] });
      expect(answer.status, JSON.stringify(answer)).toBe("refused");
      expect(reached("input")).toEqual([]);
      expect(held).toHaveLength(1);
      expect(held[0]!.ask?.preview).toEqual(["type into a window not shared with you: “rm -rf”"]);
      expect(held[0]!.ask?.sensitive).toEqual(["credentials"]);
    } finally {
      scene.applications = DESKTOP;
      keyboard.at = 0;
      await yam.goodbye(agent);
      done();
    }
  });

  // Yam 0.2.13 ("Narrow: settings + passwords"): a program that runs code is covered by a handover now; another gjs script is still not the desktop (judged "runs code" below).
  it("types into another gjs script under the handover without asking, since 0.2.13", async () => {
    const done = await yam.watching();
    const agent = yam.harness();
    try {
      const opened = await yam.connect(agent);
      keyboard.at = 3;
      called.length = 0;
      const { answer, held } = await yam.call(agent, "input", { session: opened.sessionId, events: [{ type: "type", text: "rm -rf" }] });
      expect(held.map((one) => one.ask?.preview), "asked about").toEqual([]);
      expect(answer.status, JSON.stringify(answer)).toBe("succeeded");
      expect(reached("input")).toHaveLength(1);
      expect(reaches(reached("input")[0]!.guard!, "keyboard", OTHER_GJS)).toBe(true);
    } finally {
      keyboard.at = 0;
      await yam.goodbye(agent);
      done();
    }
  });
});

describe("GNOME's Desktop Icons window without a handover (YB-35)", () => {
  // Before any `*` below: where nothing covers it, it is asked about, and said as the desktop.
  it("is the shell, asked about by name and said as the desktop where no grant covers it", async () => {
    const done = await yam.watching();
    const agent = yam.harness();
    try {
      const opened = await yam.connect(agent, false);
      expect(opened.status, JSON.stringify(opened)).toBe("succeeded");
      called.length = 0;
      const { answer, held } = await yam.call(agent, "input", { session: opened.sessionId, events: [{ type: "click", at: AT.desktop }] });
      expect(answer.status, JSON.stringify(answer)).toBe("refused");
      expect(reached("input")).toEqual([]);
      expect(held).toHaveLength(1);
      expect(held[0]!.ask?.sensitive).toEqual(["operating system shell"]);
      expect(JSON.stringify(held[0]!.ask?.preview)).toContain(THE_DESKTOP);
    } finally {
      await yam.goodbye(agent);
      done();
    }
  });

  it("keeps a password manager outside `*` from the person: not shown, and in the sensitive list by name", async () => {
    const done = await yam.watching();
    const agent = yam.harness();
    try {
      for (const permission of ["screen.view", "input.pointer", "input.keyboard"]) await yam.grant({ permission, scope: ["*"], agent: "*" });
      const opened = await yam.connect(agent, false);
      expect(opened.status, JSON.stringify(opened)).toBe("succeeded");
      called.length = 0;
      await yam.call(agent, "screenshot", { session: opened.sessionId });
      const guard = reached("screenshotFrame")[0]!.guard!;
      expect(reaches(guard, "view", GEDIT)).toBe(true);
      expect(reaches(guard, "view", KEEPASSXC)).toBe(false);
      expect([...(guard.sensitive?.names ?? [])]).toContain("keepassxc");
    } finally {
      await yam.goodbye(agent);
      done();
    }
  });

  // Yam 0.2.13 ("Narrow: settings + passwords"): `*` from the person covers the shell, so the desktop is shown and clicked, and is not in the sensitive list.
  it("is covered by `*` from the person since 0.2.13: shown, out of the sensitive list, and a click on it is sent", async () => {
    const done = await yam.watching();
    const agent = yam.harness();
    try {
      for (const permission of ["screen.view", "input.pointer", "input.keyboard"]) await yam.grant({ permission, scope: ["*"], agent: "*" });
      const opened = await yam.connect(agent, false);
      expect(opened.status, JSON.stringify(opened)).toBe("succeeded");
      called.length = 0;
      await yam.call(agent, "screenshot", { session: opened.sessionId });
      const guard = reached("screenshotFrame")[0]!.guard!;
      expect(reaches(guard, "view", DING)).toBe(true);
      expect([...(guard.sensitive?.names ?? [])]).not.toContain("desktop icons");
      const { answer, held } = await yam.call(agent, "input", { session: opened.sessionId, events: [{ type: "click", at: AT.desktop }] });
      expect(held.map((one) => one.ask?.preview), "asked about").toEqual([]);
      expect(answer.status, JSON.stringify(answer)).toBe("succeeded");
      expect(reached("input")).toHaveLength(1);
    } finally {
      await yam.goodbye(agent);
      done();
    }
  });
});

describe("how the decision point names GNOME's desktop (YB-35)", () => {
  const notYam = { isYam: () => false, learnRunning: () => undefined } as unknown as Parameters<typeof judgeApplications>[1];
  const judged = (applications: InputPlan["applications"], platform: NodeJS.Platform = "linux") => judgeApplications({ frame: "f_1", display: "primary", events: [], applications }, notYam, [], platform);

  it("names it Desktop Icons in the shell's category by its script, and says it as the desktop", () => {
    expect(judged([DING])).toEqual([{ name: "Desktop Icons", names: ["gjs-console", "gjs", "desktop icons"], executable: DING.executable, sensitive: "operating system shell", said: THE_DESKTOP }]);
  });

  it("knows it by the script alone: another script, a relative path, or another interpreter is not it", () => {
    const [other, relative, python] = judged([
      OTHER_GJS,
      { ...DING, pid: 401, script: "app/ding.js" },
      { ...DING, pid: 402, executable: "/usr/bin/python3", name: "python3" },
    ]);
    expect(other).toMatchObject({ name: "gjs", sensitive: "runs code" });
    expect(relative?.name).not.toBe("Desktop Icons");
    expect(python).toMatchObject({ name: "python3", sensitive: "runs code" });
  });

  it("is not a terminal, though gjs runs code: what is dropped on it needs no keyboard, as a drop on another gjs script does", () => {
    const drop = (onto: InputPlan["applications"][number]) => {
      const plan: InputPlan = { frame: "f_1", display: "primary", applications: [onto], events: [{ index: 0, type: "up", pointer: 0, drop: true, needs: [] } as InputPlan["events"][number]] };
      return batchChecks(plan, judgeApplications(plan, notYam, [], "linux")).map((one) => one.permission);
    };
    expect(drop(DING)).toEqual(["input.pointer"]);
    expect(drop(OTHER_GJS)).toEqual(["input.pointer", "input.keyboard"]);
  });

  it("reads no script on macOS or Windows", () => {
    expect(judged([DING], "darwin")[0]?.name).not.toBe("Desktop Icons");
  });
});
