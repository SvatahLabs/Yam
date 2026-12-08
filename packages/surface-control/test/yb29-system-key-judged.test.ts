/**
 * A key the computer keeps for itself is judged as that, and nothing else
 * (YB-29; UAT 2's re-run of Yam 0.2.0, 2026-11-11).
 *
 * Under a handover, the agent pressed Command-Space to open Spotlight. The
 * decision point judged it `input.system` on the display — allowed by the
 * handover — and also typing into the window that held the keyboard, the
 * owner's iTerm2, which no handover covers: the owner was asked about their
 * terminal for a key meant for Spotlight (`ar_37b3136d…`), could not tell
 * why, and allowed it (YB-30). The handover's words, which the owner agreed
 * to: "click, type and press the system keys in any application". A key the
 * computer keeps for itself goes to the operating system, not to a window
 * (the display driver's half of YB-29), so it is judged `input.system` alone.
 *
 * Typing, and every other key, into a terminal still asks for it, naming it
 * (YB-25): those reach the window that has the keyboard.
 *
 * Yam 0.2.13 ("Narrow: settings + passwords"): a handover covers a terminal
 * now, so typing into iTerm2 under one is sent. What it leaves asked is the
 * ask set: the cases that asked about the terminal ask about a password
 * manager with the keyboard instead, and each has a twin for the terminal.
 *
 * Shown failing on a5196c68 (agent-c-yb29-yb31.md): the first and fourth
 * cases are asked about "your terminal (iTerm2)" and refused; the plan's
 * case reads an `input.keyboard` check on iTerm2.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { InputPlan } from "@svatah/yam-surface";
import { batchChecks, batchPreview, judgeNamedApplication, systemKeyOnly } from "../src/display-access.js";
import { DOCK, ITERM, SPOTLIGHT, TEXTEDIT, called, handoverBroker, keyboard, reached, scene } from "./fixtures/handover-display.js";

/** 1Password, in the ask set (Yam 0.2.13): what a handover still leaves asked. */
const ONEPASSWORD = { pid: 600, start: "t600", executable: "/Applications/1Password.app/Contents/MacOS/1Password", name: "1Password", bundle: "com.1password.1password", ancestors: ["600@t600", "1@t1"] };
/** The screen with 1Password where iTerm2 was, holding the keyboard when a test says `keyboard.at = 1`. */
const withPasswords = (): void => {
  scene.applications = [TEXTEDIT, ONEPASSWORD, DOCK, SPOTLIGHT];
};
const withTerminal = (): void => {
  scene.applications = [TEXTEDIT, ITERM, DOCK, SPOTLIGHT];
};

let yam: Awaited<ReturnType<typeof handoverBroker>>;
beforeAll(async () => {
  yam = await handoverBroker("yb29");
});
afterAll(async () => await yam.close());

describe("a key the computer keeps for itself, with a terminal holding the keyboard (YB-29)", () => {
  it("is input.system alone under a handover: nothing is asked, it is sent, and the record holds that one decision", async () => {
    const done = await yam.watching();
    const agent = yam.harness();
    try {
      const opened = await yam.connect(agent);
      expect(opened.status, JSON.stringify(opened)).toBe("succeeded");
      keyboard.at = 1;
      called.length = 0;
      const before = (await yam.log()).length;
      const { answer, held } = await yam.call(agent, "input", { session: opened.sessionId, events: [{ type: "key", keys: "cmd+space" }] });
      expect(held.map((one) => one.ask?.preview), "asked about").toEqual([]);
      expect(answer.status, JSON.stringify(answer)).toBe("succeeded");
      expect(reached("input")).toHaveLength(1);
      const entry = (await yam.log()).slice(before).find((one) => one.kind === "input");
      expect(entry?.decisions).toEqual([expect.objectContaining({ permission: "input.system", target: "display:primary", effect: "allow", scope: ["*"], handover: true })]);
    } finally {
      keyboard.at = 0;
      await yam.goodbye(agent);
      done();
    }
  });

  it("still asks for typing into a password manager under the same handover (YB-25's ask, for the ask set)", async () => {
    const done = await yam.watching();
    const agent = yam.harness();
    withPasswords();
    try {
      const opened = await yam.connect(agent);
      keyboard.at = 1;
      called.length = 0;
      const { answer, held } = await yam.call(agent, "input", { session: opened.sessionId, events: [{ type: "type", text: "echo hi" }] });
      expect(answer.status, JSON.stringify(answer)).toBe("refused");
      expect(reached("input")).toEqual([]);
      expect(held).toHaveLength(1);
      // A window the agent may not see is not named to it (W3B-34; YB-25 names terminals only).
      expect(held[0]!.ask?.preview[0]).toBe("type into a window not shared with you: “echo hi”");
      expect(held[0]!.ask?.asks.find((one) => one.permission === "input.keyboard")?.scope).toEqual(["a window not shared with you"]);
      expect(held[0]!.ask?.sensitive).toEqual(["credentials"]);
    } finally {
      withTerminal();
      keyboard.at = 0;
      await yam.goodbye(agent);
      done();
    }
  });

  // Yam 0.2.13 ("Narrow: settings + passwords"): a handover covers a terminal, so typing into iTerm2 is sent with no ask.
  it("types into the terminal under the same handover, asking nothing, since 0.2.13", async () => {
    const done = await yam.watching();
    const agent = yam.harness();
    try {
      const opened = await yam.connect(agent);
      keyboard.at = 1;
      called.length = 0;
      const { answer, held } = await yam.call(agent, "input", { session: opened.sessionId, events: [{ type: "type", text: "echo hi" }] });
      expect(held.map((one) => one.ask?.preview), "asked about").toEqual([]);
      expect(answer.status, JSON.stringify(answer)).toBe("succeeded");
      expect(reached("input")).toHaveLength(1);
    } finally {
      keyboard.at = 0;
      await yam.goodbye(agent);
      done();
    }
  });

  it("still asks for a sequence that types another key into the password manager beside it", async () => {
    const done = await yam.watching();
    const agent = yam.harness();
    withPasswords();
    try {
      const opened = await yam.connect(agent);
      keyboard.at = 1;
      called.length = 0;
      const { answer, held } = await yam.call(agent, "input", { session: opened.sessionId, events: [{ type: "key", keys: "cmd+space Return" }] });
      expect(answer.status, JSON.stringify(answer)).toBe("refused");
      expect(reached("input")).toEqual([]);
      expect(held).toHaveLength(1);
      expect(held[0]!.ask?.asks.find((one) => one.permission === "input.keyboard")?.scope).toEqual(["a window not shared with you"]);
    } finally {
      withTerminal();
      keyboard.at = 0;
      await yam.goodbye(agent);
      done();
    }
  });

  // Yam 0.2.13: the same sequence into the terminal is covered by the handover, both halves of it.
  it("sends a sequence that types another key into the terminal beside it under the handover, since 0.2.13", async () => {
    const done = await yam.watching();
    const agent = yam.harness();
    try {
      const opened = await yam.connect(agent);
      keyboard.at = 1;
      called.length = 0;
      const before = (await yam.log()).length;
      const { answer, held } = await yam.call(agent, "input", { session: opened.sessionId, events: [{ type: "key", keys: "cmd+space Return" }] });
      expect(held.map((one) => one.ask?.preview), "asked about").toEqual([]);
      expect(answer.status, JSON.stringify(answer)).toBe("succeeded");
      expect(reached("input")).toHaveLength(1);
      const entry = (await yam.log()).slice(before).find((one) => one.kind === "input");
      expect(entry?.decisions).toEqual(expect.arrayContaining([expect.objectContaining({ permission: "input.keyboard", effect: "allow", handover: true })]));
    } finally {
      keyboard.at = 0;
      await yam.goodbye(agent);
      done();
    }
  });

  /*
   * Command-R and Control-Option-T are an application's keys on a Mac (YB-29's
   * follow-up, 0.2.1): one list for every platform made them the system's, so
   * they skipped the terminal's ask and, posted through the HID tap, landed in
   * iTerm2 all the same (YB-25's case again). On macOS only Command-Space is
   * the system's (`OS_RESERVED_CHORDS_BY_PLATFORM`), as the planner now says.
   */
  for (const keys of ["cmd+r", "ctrl+alt+t"]) {
    it(`asks for ${keys}, a Mac application's key, as typing into the password manager that holds the keyboard, under the handover (YB-25)`, async () => {
      const done = await yam.watching();
      const agent = yam.harness();
      withPasswords();
      try {
        const opened = await yam.connect(agent);
        keyboard.at = 1;
        called.length = 0;
        const { answer, held } = await yam.call(agent, "input", { session: opened.sessionId, events: [{ type: "key", keys }] });
        expect(answer.status, JSON.stringify(answer)).toBe("refused");
        expect(reached("input")).toEqual([]);
        expect(held).toHaveLength(1);
        const ask = held[0]!.ask!;
        expect(ask.preview[0]).toBe(`press ${keys} in a window not shared with you`);
        expect(ask.asks.find((one) => one.permission === "input.keyboard")?.scope).toEqual(["a window not shared with you"]);
        expect(ask.asks.map((one) => one.permission)).not.toContain("input.system");
      } finally {
        withTerminal();
        keyboard.at = 0;
        await yam.goodbye(agent);
        done();
      }
    });

    // Yam 0.2.13: into the terminal the handover covers it, and it is still judged typing into that window, not a system key.
    it(`sends ${keys} into the terminal that holds the keyboard under the handover, judged input.keyboard and not input.system, since 0.2.13`, async () => {
      const done = await yam.watching();
      const agent = yam.harness();
      try {
        const opened = await yam.connect(agent);
        keyboard.at = 1;
        called.length = 0;
        const before = (await yam.log()).length;
        const { answer, held } = await yam.call(agent, "input", { session: opened.sessionId, events: [{ type: "key", keys }] });
        expect(held.map((one) => one.ask?.preview), "asked about").toEqual([]);
        expect(answer.status, JSON.stringify(answer)).toBe("succeeded");
        expect(reached("input")).toHaveLength(1);
        const entry = (await yam.log()).slice(before).find((one) => one.kind === "input");
        const permissions = (entry?.decisions ?? []).map((one) => one.permission);
        expect(permissions).toContain("input.keyboard");
        expect(permissions).not.toContain("input.system");
      } finally {
        keyboard.at = 0;
        await yam.goodbye(agent);
        done();
      }
    });
  }

  it("asks without a handover for the system keys alone, and says no terminal", async () => {
    const done = await yam.watching();
    const agent = yam.harness();
    try {
      // Allowed for the session to see the screen: no handover, so `input.system` is not allowed.
      const opened = await yam.connect(agent, false);
      expect(opened.status, JSON.stringify(opened)).toBe("succeeded");
      keyboard.at = 1;
      called.length = 0;
      const { answer, held } = await yam.call(agent, "input", { session: opened.sessionId, events: [{ type: "key", keys: "cmd+space" }] });
      expect(answer.status, JSON.stringify(answer)).toBe("refused");
      expect(reached("input")).toEqual([]);
      expect(held).toHaveLength(1);
      const ask = held[0]!.ask!;
      expect(ask.asks).toEqual([{ permission: "input.system", scope: ["display:primary"] }]);
      expect(ask.preview).toEqual(["press cmd+space, a key your computer keeps for itself"]);
      expect(JSON.stringify(ask)).not.toContain("iTerm2");
      expect(ask.sensitive ?? []).toEqual([]);
    } finally {
      keyboard.at = 0;
      await yam.goodbye(agent);
      done();
    }
  });
});

describe("which key events are the computer's alone, as a batch is planned (YB-29)", () => {
  const iTerm = judgeNamedApplication("iTerm2", "darwin");
  const plan = (events: InputPlan["events"]): InputPlan => ({ display: "primary", applications: [{ pid: 300, executable: "/Applications/iTerm.app/Contents/MacOS/iTerm2", name: "iTerm2", bundle: "com.googlecode.iterm2" }], events });
  const permissions = (events: InputPlan["events"]): string[] => batchChecks(plan(events), [iTerm]).map((one) => `${one.permission} ${one.target}`);

  it("judges one chord the computer keeps — pressed, held or put down — as input.system on the display alone", () => {
    for (const event of [
      { index: 0, type: "key", keyboard: 0, needs: ["input.system"] as const, keys: "cmd+space" },
      { index: 0, type: "hold", keyboard: 0, needs: ["input.system"] as const, keys: "cmd+space" },
      { index: 0, type: "keyDown", keyboard: 0, needs: ["input.system"] as const, keys: "space" },
    ]) {
      expect(systemKeyOnly(event), event.type).toBe(true);
      expect(permissions([event]), event.type).toEqual(["input.system display:primary"]);
    }
  });

  it("judges typing, other keys, a sequence with another chord and a release as typing into the window with the keyboard", () => {
    expect(permissions([{ index: 0, type: "key", keyboard: 0, needs: ["input.system"], keys: "cmd+space a" }])).toEqual(["input.keyboard iTerm2", "input.system display:primary"]);
    expect(permissions([{ index: 0, type: "key", keyboard: 0, needs: [], keys: "Return" }])).toEqual(["input.keyboard iTerm2"]);
    expect(permissions([{ index: 0, type: "type", keyboard: 0, needs: [], text: "ls" }])).toEqual(["input.keyboard iTerm2"]);
    expect(permissions([{ index: 0, type: "keyUp", keyboard: 0, needs: [], keys: "cmd" }])).toEqual(["input.keyboard iTerm2"]);
    // A paste chord lands in the window it is pressed in.
    expect(permissions([{ index: 0, type: "key", keyboard: 0, needs: ["clipboard.read"], keys: "cmd+v" }])).toEqual(["input.keyboard iTerm2", "clipboard.read display:primary"]);
  });

  it("says a key the computer keeps as that, in no window, and no risk of the window with the keyboard", () => {
    expect(batchPreview(plan([{ index: 0, type: "key", keyboard: 0, needs: ["input.system"], keys: "cmd+space" }]), [iTerm], [])).toEqual(["press cmd+space, a key your computer keeps for itself"]);
    expect(batchPreview(plan([{ index: 0, type: "key", keyboard: 0, needs: [], keys: "Return" }]), [iTerm], [])).toEqual(["iTerm2 runs commands as you: allowing it allows everything you can do.", "press Return in iTerm2"]);
  });
});
