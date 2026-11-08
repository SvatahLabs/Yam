/**
 * `yam access log` says when retention cut a day, and why (W1B-26).
 *
 * The owner's answer on audit flooding (2026-10-10) came with a rule for any
 * answer: the person is told when retention removed a day. The log's entries
 * said so — a `retention-cut` entry for each file — and the sentence a person
 * reads counted entries and said nothing else. It also says when Yam refused a
 * writer for writing more than the audit keeps.
 */
import { describe, expect, it } from "vitest";
import { WORDS_RULES, wordsFindings } from "@svatah/yam-screens";
import { accessSentence } from "../src/commands/access.js";

describe("the log's sentence (W1B-26)", () => {
  it("names each day retention removed, and why", () => {
    const said = accessSentence("log", 200, {
      verified: true,
      entries: [
        { kind: "retention-cut", detail: { file: "2026-09-02.jsonl", reason: "age" } },
        { kind: "retention-cut", detail: { file: "2026-09-20.jsonl", reason: "size" } },
        { kind: "access", detail: { event: "access.stopped" } },
      ],
    });
    expect(said).toContain("2026-09-02");
    expect(said).toContain("2026-09-20");
    expect(said).toMatch(/older than/);
    expect(said).toMatch(/size/);
  });

  it("says when Yam refused a writer for writing too much", () => {
    const said = accessSentence("log", 200, {
      entries: [{ kind: "access", principal: { label: "flooder (MCP)" }, detail: { event: "audit.limited", writer: "cfg_1", until: "2026-10-10T23:00:00.000Z" } }],
    });
    expect(said).toContain("flooder (MCP)");
    expect(said).toContain("2026-10-10T23:00:00.000Z");
  });

  it("says nothing of either when there is nothing to say", () => {
    expect(accessSentence("log", 200, { verified: true, entries: [{ kind: "access", detail: {} }] })).toBe(
      "1 entries. The chain is intact: nothing was edited, removed, moved or cut off.",
    );
  });
});

/*
 * A batch of input on the screen, as `yam access log` reads it (W3B-38;
 * design §9, EX-04). The batch's entry holds what decided it — each
 * permission and what it was for, the effect, and what allowed or refused it:
 * a permission and its scope, a request and the person's answer, a switch, a
 * stop — and the screenshot its points were in. The log said how many entries
 * there were and nothing of any of them. Its words are a person's: what an
 * agent did and where, what allowed it, in the glossary's words; the ids are
 * the log's, for `yam access requests` and `yam access grants`.
 */
describe("a batch on the screen, in words (W3B-38)", () => {
  const agent = { id: "p_7c1e", kind: "agent", label: "Claude Code (MCP) · ~/proj", verified: true };
  const allowed = {
    seq: 42,
    at: "2026-10-17T14:22:07.512Z",
    kind: "input",
    principal: agent,
    decisions: [
      { permission: "input.pointer", target: "gedit", effect: "allow", source: "g_31d0ab", scope: ["gedit"], origin: "policy" },
      { permission: "input.keyboard", target: "gedit", effect: "allow", source: "g_9f2k1x", scope: ["gedit"], origin: "approval", request: "ar_88aa77", answer: "approved" },
      { permission: "clipboard.read", target: "display::99", effect: "allow", source: "g_launch_3", scope: ["*"], origin: "launch", confirmed: true },
    ],
    operation: {
      name: "input",
      session: "s_19ab",
      requestId: "req_88",
      frame: "f_203",
      events: [
        { type: "click", at: [412, 288], app: "gedit", outcome: "succeeded" },
        { type: "type", length: 14, secret: false, app: "gedit", outcome: "succeeded" },
        { type: "key", keys: { printable: true, length: 3, secret: true }, app: "gedit", outcome: "succeeded" },
        { type: "key", keys: "ctrl+s", app: "gedit", outcome: "succeeded" },
      ],
    },
    outcome: "succeeded",
  };
  const refused = {
    seq: 43,
    at: "2026-10-17T14:23:00.000Z",
    kind: "input",
    principal: agent,
    decisions: [{ permission: "input.pointer", target: "xterm", effect: "ask", source: "default", request: "ar_99bb11", answer: "denied" }],
    operation: { name: "input", session: "s_19ab", frame: "f_204", events: [{ type: "click", at: [900, 300], outcome: "refused PERMISSION_REQUIRED" }, { type: "type", length: 6, secret: false, outcome: "not-run" }] },
    outcome: "refused PERMISSION_REQUIRED",
  };
  const off = { ...refused, seq: 44, decisions: [{ permission: "input.keyboard", target: "gedit", effect: "deny", source: "switch", code: "PERMISSION_REQUIRED", kind: "off" }] };
  const stopped = { ...refused, seq: 45, decisions: [{ effect: "deny", source: "stop", code: "ACCESS_STOPPED", kind: "stopped" }], outcome: "refused ACCESS_STOPPED" };
  const known = { ...allowed, seq: 46, decisions: [{ permission: "input.pointer", target: "gedit", effect: "allow", source: "g_known_k_1_input_pointer", scope: ["*"], origin: "policy", known: "k_1" }] };
  const said = accessSentence("log", 200, { verified: true, entries: [allowed, refused, off, stopped, known] });

  it("says what each batch did, where, and what came of it", () => {
    expect(said).toContain("5 entries. The chain is intact");
    expect(said).toContain("17 October 2026, 14:22:07 UTC");
    expect(said).toContain("Claude Code, in session s_19ab: clicked in gedit; typed 14 characters in gedit; pressed 3 keys that type characters, a secret it declared, in gedit; pressed ctrl+s in gedit. It went through.");
    expect(said).toContain("would have clicked (refused); would have typed 6 characters (not run). Refused: it was not allowed.");
  });

  it("says what allowed or refused it, and the screenshot its points were in", () => {
    expect(said).toContain("Allowed to move and click your pointer in gedit by permission g_31d0ab, which you gave, for gedit.");
    expect(said).toContain("Allowed to type and press keys in gedit by permission g_9f2k1x, for gedit, after request ar_88aa77: you allowed it.");
    // The clipboard is the whole computer's: its grant names nothing, so the sentence ends there (c127's W5-1211 words in screens).
    expect(said).toContain("Allowed to read what is on your clipboard by permission g_launch_3, from how its server was started, which you confirmed.");
    expect(said).toContain("Its points are in screenshot f_203.");
    expect(said).toContain("Asked you to let it move and click your pointer in xterm, in request ar_99bb11: you said no.");
    expect(said).toContain("Refused to let it type and press keys in gedit: you turned that Off.");
    expect(said).toContain("Refused: agents were stopped.");
    expect(said).toContain("Allowed to move and click your pointer in gedit because you set it to Allow among the programs Yam knows.");
  });

  it("says it in a person's words: no permission's or answer's code, no path; the ids are the log's", () => {
    for (const code of ["input.pointer", "input.keyboard", "clipboard.read", "PERMISSION_REQUIRED", "ACCESS_STOPPED", "policy", "approval", "display::99", "g_known_", "~/proj", "(MCP)"]) expect(said).not.toContain(code);
    const rules = WORDS_RULES.filter((one) => one.id !== "id-as-label");
    expect(said.split("\n").flatMap((line) => wordsFindings(line, {}, rules))).toEqual([]);
  });
});

/*
 * What an agent wrote into a batch's entry is drawn, never obeyed, by the
 * person's terminal (the wave 3b verification's re-check of W3B-38,
 * check-broker). A key's name is any string the agent sends, and an event's
 * application is a process's name, which the process chooses; the entry keeps
 * both, a refused batch's too. `yam access log` printed them as they were, so
 * an agent's `ESC ] 0 ; … BEL` retitled the person's terminal and `ESC [ 2 K`
 * erased the log's own line.
 */
describe("a batch's words, with what an agent wrote in it (W3B-38)", () => {
  it("prints no control character an agent or a process put in the entry", () => {
    const said = accessSentence("log", 200, {
      verified: true,
      entries: [
        {
          seq: 7,
          at: "2026-10-14T20:20:00.000Z",
          kind: "input",
          principal: { id: "p_1", kind: "agent", label: "an agent (MCP)", verified: true },
          operation: {
            name: "input",
            session: "s_1",
            frame: "f_1",
            events: [
              { type: "key", keys: "ctrl+\u001b]0;PWNED\u0007\u001b[2K", app: "gedit\u001b[1A", outcome: "refused INVALID_ARGUMENT" },
              { type: "type", text: "one\ntwo\u009b31m", length: 9, app: "gedit", outcome: "succeeded" },
            ],
          },
          decisions: [{ permission: "input.keyboard", target: "gedit\u001b[2J", effect: "allow", source: "g_1", scope: ["gedit\u001b[2J"], origin: "policy" }],
          outcome: "refused INVALID_ARGUMENT",
        },
      ],
    });
    // Every control character but the line breaks the sentence itself is made of.
    expect([...said].filter((one) => one !== "\n" && /\p{Cc}/u.test(one))).toEqual([]);
    expect(said).toContain("pressed ctrl+]0;PWNED[2K in gedit[1A");
    expect(said).toContain("typed “one⏎two31m”");
  });

  /*
   * The batches were drawn, and the rest was not (wave 4's verification,
   * re-checking W3B-38): a grant's scope is what an agent asked for, and the
   * log's "refused until" line names an agent by its label, and both reached
   * the terminal with their escapes (W4-28).
   */
  it("prints no control character in a grant's scope, an agent's label or the log's refusal line", () => {
    const ESC = "\u001b]0;PWNED\u0007\u001b[2K";
    const controls = (said: string): string[] => [...said].filter((one) => one !== "\n" && /\p{Cc}/u.test(one));
    const grants = accessSentence("grants", 200, { grants: [{ id: "g_1", principal: "p_x", permission: "window.manage", scope: [`gedit${ESC}`], effect: "allow", lifetime: { kind: "once" }, origin: "approval" }] });
    expect(controls(grants)).toEqual([]);
    expect(grants).toContain("window.manage gedit]0;PWNED[2K");
    const log = accessSentence("log", 200, { entries: [{ kind: "operation", principal: { label: `agent ${ESC} (MCP)` }, detail: { event: "audit.limited", writer: "w", until: "t" } }] });
    expect(controls(log)).toEqual([]);
    expect(log).toContain("Yam refused agent ]0;PWNED[2K (MCP) until t");
    const agents = accessSentence("agents", 200, { agents: [{ id: "a_1", label: `agent ${ESC} (MCP)`, connected: true, transport: "stdio", verified: false }] });
    expect(controls(agents)).toEqual([]);
  });

  /*
   * And the rest of what `yam access` prints of what a program or an agent
   * named (the wave 4 verification's revert round of W4-28): a known
   * program's label and the real path of its executable, which an agent named,
   * and the program macOS says holds a permission each reached the terminal
   * with their escapes. Every other answer that names something is held to
   * the same.
   */
  it("prints no control character in a known program, the program holding a permission, or anything else a command names", () => {
    const ESC = "\u001b]0;PWNED\u0007\u001b[2K";
    const controls = (said: string): string[] => [...said].filter((one) => one !== "\n" && /\p{Cc}/u.test(one));
    const said: Record<string, string> = {
      controls: accessSentence("controls", 200, {
        switches: [],
        known: [
          { id: "k_1", label: `tool ${ESC}`, effect: "ask", identity: { kind: "executable", path: `/tmp/x${ESC}/tool` }, written: "allow", notAllowed: `it is a shell ${ESC}` },
          { id: "k_2", label: `agent ${ESC}`, effect: "deny", identity: { kind: "agent" } },
        ],
      }),
      os: accessSentence("os", 200, { rows: [{ permission: "Accessibility", state: "denied", holder: { program: `Term${ESC}`, isYam: false }, fix: `Open System Settings ${ESC}`, canRequest: true }] }),
      known: accessSentence("known", 200, { known: { label: `tool ${ESC}`, effect: "allow" } }),
      shares: accessSentence("shares", 200, { shares: [{ session: `s_1${ESC}`, agent: `agent ${ESC}`, at: "t" }] }),
      share: accessSentence("share", 200, { session: `s_1${ESC}`, agent: `agent ${ESC}` }),
      unshare: accessSentence("unshare", 200, { session: `s_1${ESC}`, agent: `agent ${ESC}` }),
      confirm: accessSentence("confirm", 200, { configuration: `c_1${ESC}` }),
      "os-request": accessSentence("os-request", 200, { permission: `Accessibility${ESC}`, state: "asked" }),
      status: accessSentence("status", 200, { you: { kind: "agent", label: `agent ${ESC}` }, brokers: [{ pid: 1, stateDir: `/tmp/state${ESC}`, canonical: false }] }),
    };
    expect(Object.entries(said).filter(([, sentence]) => controls(sentence).length > 0).map(([name]) => name)).toEqual([]);
    expect(said["controls"]).toContain("k_1  tool ]0;PWNED[2K");
    expect(said["controls"]).toContain("program at /tmp/x]0;PWNED[2K/tool");
    expect(said["os"]).toContain("held by Term]0;PWNED[2K (not Yam)");
    // The line breaks the sentences are made of stay.
    expect(said["os"]?.split("\n")).toHaveLength(2);
    expect(said["controls"]).toContain("\n    Your settings say Allow for it");
  });
});

/*
 * A drag, as `yam access log` reads it (W5-710): what was sent, and that
 * whether anything took the drop is not known. It read "dragged in chrome"
 * and "It went through." for a drag whose drop Chromium never made (W5-417).
 */
describe("a drag in the log's sentence (W5-710)", () => {
  const agent = { id: "p_7c1e", kind: "agent", label: "Claude Code (MCP) · ~/proj", verified: true };
  const dragged = {
    seq: 50,
    at: "2026-11-03T19:27:23.000Z",
    kind: "input",
    principal: agent,
    operation: {
      name: "input",
      session: "s_19ab",
      events: [
        { type: "drag", at: [236, 319], to: [776, 359], app: "chrome", outcome: "succeeded", drop: "unknown" },
        { type: "down", at: [236, 319], app: "chrome", outcome: "succeeded" },
        { type: "move", at: [776, 359], outcome: "succeeded" },
        { type: "up", app: "chrome", outcome: "succeeded", drop: "unknown" },
        { type: "click", at: [226, 569], app: "chrome", outcome: "succeeded" },
      ],
    },
    outcome: "succeeded",
  };
  const said = accessSentence("log", 200, { verified: true, entries: [dragged] });

  it("says the drag and the up that let go of one were sent, and that whether anything took the drop is not known", () => {
    expect(said).toContain(
      "Claude Code, in session s_19ab: dragged in chrome (sent; whether anything took the drop is not known); pressed a button in chrome; moved the pointer; let go of a button in chrome (sent; whether anything took the drop is not known); clicked in chrome.",
    );
  });

  it("says it in a person's words", () => {
    const rules = WORDS_RULES.filter((one) => one.id !== "id-as-label");
    expect(said.split("\n").flatMap((line) => wordsFindings(line, {}, rules))).toEqual([]);
  });
});

/*
 * An act whose caller went while it waited for the person's hands, as `yam
 * access log` reads it (W5-865). L70-2 on GNOME: nothing was dispatched, the
 * entry's outcome is "failed SESSION_CLOSED" and its click's own "unknown",
 * and the log read "clicked (what came of it is not known). It did not run to
 * the end." An input batch ends SESSION_CLOSED only before its first event:
 * its session was not open, or the agent, its caller or the session went
 * while it waited (W5-709). So nothing of it was sent, and the log says so.
 */
describe("an act that ended before it began, in the log's sentence (W5-865)", () => {
  const agent = { id: "p_7c8b_WpJPVLa", kind: "agent", label: "g5-gone (MCP) · ~/yam", verified: true };
  const ended = (outcome: string) => ({
    seq: 8,
    at: "2026-11-04T06:46:23.528Z",
    kind: "input",
    principal: agent,
    operation: { name: "input", session: "s_c9f975ec4d00", frame: "f_d6e6deda0d7419fd", events: [{ type: "click", at: [1010, 544], button: "left", count: 1, outcome }] },
    decisions: [{ permission: "input.pointer", target: "gedit", effect: "allow", source: "g_Ks4_5ADWqzAI", scope: ["gedit"], origin: "approval", request: "ar_cf1ebb03d34e738a1d8b24f5", answer: "approved" }],
    outcome: "failed SESSION_CLOSED",
  });

  for (const [recorded, outcome] of [
    ["as L70-2 recorded its click", "unknown"],
    ["as a broker that keeps each event's outcome records it", "not-run"],
  ] as const) {
    it(`says nothing was sent, and why, ${recorded}`, () => {
      const said = accessSentence("log", 200, { verified: true, entries: [ended(outcome)] });
      expect(said).toContain("g5-gone, in session s_c9f975ec4d00: would have clicked (not sent). Nothing was sent: the agent or its caller went, or its session closed, before it began.");
      expect(said).not.toContain("not known");
      expect(said).not.toContain("did not run to the end");
      const rules = WORDS_RULES.filter((one) => one.id !== "id-as-label");
      expect(said.split("\n").flatMap((line) => wordsFindings(line, {}, rules))).toEqual([]);
    });
  }

  /*
   * W5-1313: `yam surface input` with no session failed SESSION_NOT_FOUND,
   * and the log read "An unnamed program, in session : typed 7 characters
   * (what came of it is not known). It did not run to the end." Nothing could
   * have been typed, and the session was empty.
   */
  it("says nothing was sent for an act that named no open session, and names no empty session (W5-1313)", () => {
    const unnamed = { id: "p_IKelCus87GPZ", kind: "unattributed", label: "An unnamed program · command line · pid 2618", verified: true };
    for (const session of ["", "s_gone"]) {
      const entry = { ...ended("unknown"), principal: unnamed, decisions: [], operation: { name: "input", session, events: [{ type: "type", length: 7, secret: false, outcome: "unknown" }] }, outcome: "failed SESSION_NOT_FOUND" };
      const said = accessSentence("log", 200, { verified: true, entries: [entry] });
      expect(said, session).toContain("Nothing was sent: it named no session that is open.");
      expect(said, session).not.toContain("not known");
      expect(said, session).not.toContain("did not run to the end");
      expect(said, session).not.toContain("in session :");
    }
  });

  it("still says a batch that failed part-way did not run to the end", () => {
    const partWay = { ...ended("succeeded"), outcome: "failed OUTCOME_UNKNOWN" };
    expect(accessSentence("log", 200, { verified: true, entries: [partWay] })).toContain("clicked. It did not run to the end.");
  });

  it("says which of the three ended the wait, and which wait, when the log keeps it (W5-960)", () => {
    for (const [by, waited, words] of [
      ["caller-gone", "hands", "Nothing was sent: its caller went away while it waited for your hands to be off the keyboard and mouse."],
      ["agent-left", "notification", "Nothing was sent: the agent left while it waited for a notification to go."],
      ["session-ended", "hands", "Nothing was sent: its session closed while it waited for your hands to be off the keyboard and mouse."],
    ] as const) {
      const entry = ended("not-run");
      const kept = { ...entry, operation: { ...entry.operation, ended: by, waited, nothingSent: true } };
      const said = accessSentence("log", 200, { verified: true, entries: [kept] });
      expect(said).toContain(`clicked (not sent). ${words}`);
      const rules = WORDS_RULES.filter((one) => one.id !== "id-as-label");
      expect(said.split("\n").flatMap((line) => wordsFindings(line, {}, rules))).toEqual([]);
    }
  });
});
