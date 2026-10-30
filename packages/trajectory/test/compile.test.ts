/**
 * Turning calls into sentences (T5.5, REQ-BEH-4, LLD §13.4).
 *
 * The end-to-end proof — a real MCP client, a real browser, and the six-call
 * exploration from T4.6 — is `packages/cli/test/trajectory-compile.test.ts`.
 * What is here is the translation itself, which is where the design lives and
 * where a reviewer has to be able to check it by reading: which call becomes
 * which sentence, which element becomes which phrase, and what happens to the
 * ones that cannot be phrased at all.
 */
import { describe, expect, it } from "vitest";
import type { ElementDescription } from "@svatah/yam-schema";
import {
  captureNameFor,
  compileTrajectory,
  draftFor,
  phraseFor,
  sentenceForAct,
  sentenceForCheck,
  sentenceForRead,
  type TrajectoryLine,
} from "../src/index.js";

const describeOf = (parts: Partial<ElementDescription> = {}): ElementDescription => ({
  ref: "r1",
  role: "button",
  name: "Sign in",
  tag: "button",
  attrs: { "data-testid": "sign-in" },
  text: "Sign in",
  neighbours: { before: [], after: [] },
  rolePath: ["main"],
  box: [0, 0, 100, 30],
  index: 0,
  states: [],
  ...parts,
});

const line = (parts: Partial<TrajectoryLine> & { call: TrajectoryLine["call"] }): TrajectoryLine =>
  ({
    seq: 1,
    intent: "do the thing",
    at: "2026-09-04T00:00:00.000Z",
    ...parts,
  }) as TrajectoryLine;

describe("the noun phrase comes from `describe` (LLD §13.4)", () => {
  it("uses the accessible name and a role word a person would write", () => {
    expect(phraseFor(describeOf({ role: "button", name: "Sign in" }))).toBe("the Sign in button");
    expect(phraseFor(describeOf({ role: "link", name: "Docs" }))).toBe("the Docs link");
    expect(phraseFor(describeOf({ role: "textbox", name: "Username" }))).toBe(
      "the Username field",
    );
  });

  it("leaves out a role that has no word, rather than inventing one", () => {
    // "the Notice generic" is not a phrase anyone writes.
    expect(phraseFor(describeOf({ role: "generic", name: "Notice" }))).toBe("the Notice");
  });

  it("falls back to the test id, then the text, then the tag", () => {
    expect(
      phraseFor(describeOf({ name: undefined, attrs: { "data-testid": "book-now" } })),
    ).toBe("the book now button");
    expect(phraseFor(describeOf({ name: undefined, attrs: {}, text: "Slot booked." }))).toBe(
      "the Slot booked. button",
    );
    expect(
      phraseFor(describeOf({ name: undefined, attrs: {}, text: "", tag: "div", role: "generic", index: 3 })),
    ).toBe("the div 4");
  });
});

describe("a capture name is derived, not invented", () => {
  it("camel-cases the phrase and names the kind", () => {
    expect(captureNameFor("the Username field", "value")).toBe("usernameFieldValue");
    expect(captureNameFor("the schedule heading", "text")).toBe("scheduleHeadingText");
  });
});

describe("each call kind becomes its canonical sentence", () => {
  it("maps `act` kinds to the grammar's verbs", () => {
    const at = "the Sign in button";
    expect(sentenceForAct("click", {}, at)).toBe("Click the Sign in button");
    expect(sentenceForAct("type", { value: "alice" }, at)).toBe(
      'Type "alice" into the Sign in button',
    );
    expect(sentenceForAct("selectOption", { value: "08" }, at)).toBe(
      'Select "08" in the Sign in button',
    );
    expect(sentenceForAct("setChecked", { checked: false }, at)).toBe(
      "Uncheck the Sign in button",
    );
    // The grammar's pattern 11: `Press "<key>"`, and `Press "<key>" in the <target>` (W3B-64).
    expect(sentenceForAct("press", { key: "Enter" }, undefined)).toBe('Press "Enter"');
    expect(sentenceForAct("press", { key: "Tab" }, "the username field")).toBe('Press "Tab" in the username field');
    expect(sentenceForAct("navigate", { url: "/login" }, undefined)).toBe('Open "/login"');
    expect(sentenceForAct("refresh", {}, undefined)).toBe("Refresh the page");
  });

  it("escapes a literal so the sentence still parses", () => {
    expect(sentenceForAct("type", { value: 'a "quoted" word' }, "the field")).toBe(
      'Type "a \\"quoted\\" word" into the field',
    );
  });

  it("has no sentence for an action it cannot phrase, rather than a wrong one", () => {
    // `evaluate` and `screenshot` have grammar forms and no useful *call*-driven
    // one: what script, and named what? A `// review:` is the honest answer.
    expect(sentenceForAct("evaluate", {}, "the field")).toBeUndefined();
    expect(sentenceForAct("click", {}, undefined)).toBeUndefined();
  });

  it("maps `read` to a capture and `check` to an expectation", () => {
    expect(sentenceForRead("value", "the Username field", "usernameFieldValue")).toBe(
      "Remember the value of the Username field as usernameFieldValue",
    );
    expect(sentenceForCheck({ kind: "visible" }, "ref", "the Sign in button")).toBe(
      "The Sign in button should be visible",
    );
    expect(sentenceForCheck({ kind: "visible", negate: true }, "ref", "the error")).toBe(
      "The error should not be visible",
    );
    expect(
      sentenceForCheck({ kind: "urlContains", value: { value: "/dashboard" } }, "page", undefined),
    ).toBe('The URL should contain "/dashboard"');
  });
});

describe("what is and is not a step", () => {
  it("does not make a step of a snapshot", () => {
    // An agent taking a snapshot is *looking*. A replay does not need to be told
    // to look; the resolver takes whatever snapshots it needs.
    expect(draftFor(line({ call: "snapshot" }))).toBeUndefined();
  });

  it("keeps a call that failed, as something to review", () => {
    const draft = draftFor(
      line({ call: "act", args: { action: "click" }, error: "no such reference r9999" }),
    );
    expect(draft?.sentence).toBeUndefined();
    expect(draft?.why).toContain("no such reference");
  });
});

describe("grouping and the proposal (LLD §13.4)", () => {
  const trajectory: TrajectoryLine[] = [
    line({ seq: 1, call: "snapshot", intent: "look at the page" }),
    line({
      seq: 2,
      call: "act",
      intent: "sign in as the enterprise user",
      url: "http://app.test/login",
      snapshotHash: "h1",
      args: { action: "type", args: { value: "alice" } },
      describe: describeOf({ role: "textbox", name: "Username", attrs: { "data-testid": "username" } }),
    }),
    line({
      seq: 3,
      call: "act",
      intent: "sign in as the enterprise user",
      url: "http://app.test/login",
      snapshotHash: "h1",
      args: { action: "click" },
      describe: describeOf({ name: "Sign In", attrs: { "data-testid": "login-submit" } }),
    }),
    line({
      seq: 4,
      call: "check",
      intent: "confirm the dashboard loaded",
      url: "http://app.test/dashboard",
      snapshotHash: "h2",
      args: { subject: "page", predicate: { kind: "urlContains", value: { value: "/dashboard" } } },
    }),
  ];

  it("makes consecutive calls with one intent into one step", () => {
    /*
     * "sign in as the enterprise user" over a type and a click is one thing the
     * agent meant. Two steps with one sentence between them would be that
     * sentence twice.
     */
    const compiled = compileTrajectory(trajectory, { now: "2026-09-04T00:00:00.000Z" });
    expect(compiled.steps.total).toBe(2);
    expect(compiled.proposal.flow).toContain("Click the Sign In button");
    expect(compiled.proposal.flow).toContain('The URL should contain "/dashboard"');
  });

  it("names the story after the first thing the agent did, not the first look", () => {
    const compiled = compileTrajectory(trajectory, { now: "2026-09-04T00:00:00.000Z" });
    expect(compiled.proposal.name).toBe("sign-in-as-the-enterprise-user");
  });

  it("keys a binding by the page the call was made on", () => {
    const compiled = compileTrajectory(trajectory, { now: "2026-09-04T00:00:00.000Z" });
    const login = compiled.proposal.bindings.find((one) => one.id.includes("login"));
    expect(login?.entries[0]?.context.pattern).toBe("/login");
    // The structural hash the trajectory recorded, not one invented here.
    expect(login?.entries[0]?.context.hash).toBe("h1");
    expect(login?.entries[0]?.verified).toBe(false);
  });

  it("is a function of the trajectory: two compiles are the same bytes", () => {
    // `now` fixed, as `--stable` fixes `generatedAt`. Without that property a
    // proposal could not be reviewed as a diff.
    const a = compileTrajectory(trajectory, { now: "2026-09-04T00:00:00.000Z" });
    const b = compileTrajectory(trajectory, { now: "2026-09-04T00:00:00.000Z" });
    expect(JSON.stringify(a.proposal)).toBe(JSON.stringify(b.proposal));
  });

  it("names a recording with no intent after its first sentence, not the placeholder (owner's UAT)", () => {
    // A person's steps in Do carry no intent; the story was "(no intent recorded)".
    const recorded = [
      { ...line({ seq: 1, call: "act", url: "http://app.test/", args: { action: "click" }, describe: describeOf({ role: "link", name: "Dashboard" }) }), intent: undefined },
    ] as unknown as TrajectoryLine[];
    const compiled = compileTrajectory(recorded, { now: "2026-09-04T00:00:00.000Z" });
    expect(compiled.proposal.name).toBe("click-the-dashboard-link");
    expect(compiled.proposal.flow).not.toContain("no intent recorded");
  });

  it("keeps each call with no intent as a step of its own (owner's UAT)", () => {
    // Four clicks in Do were one step: "no intent" was read as one shared intent.
    const click = (seq: number, name: string): TrajectoryLine =>
      ({ ...line({ seq, call: "act", url: "http://app.test/", args: { action: "click" }, describe: describeOf({ role: "link", name }) }), intent: undefined }) as unknown as TrajectoryLine;
    const compiled = compileTrajectory([click(1, "Dashboard"), click(2, "Docs"), click(3, "Widgets")], { now: "2026-09-04T00:00:00.000Z" });
    expect(compiled.steps.total).toBe(3);
    for (const name of ["Dashboard", "Docs", "Widgets"]) expect(compiled.proposal.flow).toContain(`Click the ${name} link`);
  });

  it("says a recording was recorded, not what an agent said (owner's UAT)", () => {
    const click = { ...line({ seq: 1, call: "act", url: "http://app.test/", args: { action: "click" }, describe: describeOf({ role: "link", name: "Docs" }) }), intent: undefined } as unknown as TrajectoryLine;
    const recorded = compileTrajectory([click], { now: "2026-09-04T00:00:00.000Z", recorded: true }).proposal.flow;
    expect(recorded).toMatch(/^\/\/ Recorded in Do\./);
    expect(recorded).not.toContain("agent");
    expect(compileTrajectory([click], { now: "2026-09-04T00:00:00.000Z" }).proposal.flow).toMatch(/^\/\/ Proposed from a trajectory/);
  });

  it("compiles nothing from an empty trajectory, and says so rather than throwing", () => {
    const compiled = compileTrajectory([], { now: "2026-09-04T00:00:00.000Z" });
    expect(compiled.steps).toEqual({ total: 0, compiled: 0, rate: 0 });
    expect(compiled.proposal.bindings).toEqual([]);
  });
});

describe("a withheld secret becomes an input, never text (SF-15)", () => {
  const signIn: TrajectoryLine[] = [
    line({
      seq: 1,
      call: "act",
      intent: "enter the email",
      url: "http://app.test/login",
      args: { action: "type", args: { value: "ada@example.test" } },
      describe: describeOf({ role: "textbox", name: "Email", attrs: { type: "email" } }),
    }),
    line({
      seq: 2,
      call: "act",
      intent: "enter the password",
      url: "http://app.test/login",
      args: { action: "type", args: { value: "[REDACTED]" } },
      describe: describeOf({ role: "textbox", name: "Password", attrs: { type: "password" } }),
    }),
  ];

  it("types the input rather than the placeholder", () => {
    expect(sentenceForAct("type", { value: "[REDACTED]" }, "the Password field")).toBe(
      "Type {input.passwordField} into the Password field",
    );
    expect(draftFor(signIn[1]!)?.secretInput).toBe("passwordField");
  });

  it("leaves a step that carries only part of a secret for a person to write", () => {
    const partial = draftFor(
      line({ seq: 3, call: "act", args: { action: "type", args: { value: "user:[REDACTED]" } }, describe: describeOf({ role: "textbox", name: "Token" }) }),
    );
    expect(partial?.sentence).toBeUndefined();
    expect(partial?.why).toContain("withheld as a secret");
    const checked = draftFor(
      line({ seq: 4, call: "check", args: { subject: "ref", predicate: { kind: "value", value: "[REDACTED]" } }, describe: describeOf({ role: "textbox", name: "Password" }) }),
    );
    expect(checked?.sentence).toBeUndefined();
  });

  it("declares the input on the story, and the step compiles", () => {
    const compiled = compileTrajectory(signIn, {
      now: "2026-09-04T00:00:00.000Z",
      storyName: "Sign in",
    });
    expect(compiled.review).toEqual([]);
    expect(compiled.steps.compiled).toBe(2);
    expect(compiled.proposal.flow).toContain("story: Sign in\ninputs: passwordField: secret\n");
    expect(compiled.proposal.flow).toContain("Type {input.passwordField} into the Password field");
    expect(compiled.proposal.flow).not.toContain("[REDACTED]");
    expect(compiled.proposal.story).toBeDefined();
  });
});

/*
 * A display session's events (computer-control CC-13, CC-21; CA-K07,
 * CA-K10). The broker records what each was and what hit-testing found, never
 * where; the compiler makes a pointer event on an element that element's
 * sentence with an unverified binding, and one on an unlabelled region a line
 * to write, each its own step whatever the intent.
 */
describe("events on the screen become steps, never points (CC-13, CC-21)", () => {
  const input = (seq: number, args: Record<string, unknown>, intent?: string): TrajectoryLine =>
    ({ seq, at: `2026-10-14T00:00:0${String(seq)}.000Z`, call: "input", args, ...(intent === undefined ? {} : { intent }) }) as TrajectoryLine;
  const save = { role: "button", name: "Save", description: "Save the document" };

  it("re-grounds a click on an element to its sentence, and a click on nothing labelled to a line to write", () => {
    const compiled = compileTrajectory(
      [
        input(1, { type: "click", application: "gedit", element: save }),
        input(2, { type: "click", application: "mypaint" }),
        input(3, { type: "click", count: 2, application: "gedit", element: save }),
        input(4, { type: "click", button: "right", application: "gedit", element: save }),
        input(5, { type: "key", keys: "ctrl+s", application: "gedit" }),
        input(6, { type: "type", value: "[REDACTED]", application: "gedit" }),
        input(7, { type: "wait", durationMs: 100 }),
        input(8, { type: "drag", application: "mypaint" }),
      ],
      { now: "2026-10-14T00:00:00.000Z", storyName: "Pixels" },
    );
    const flow = compiled.proposal.flow;
    expect(flow).toMatch(/^ {2}Click the Save button$/m);
    expect(flow).toMatch(/^ {2}Double-click the Save button$/m);
    expect(flow).toMatch(/^ {2}Right-click the Save button$/m);
    expect(flow.match(/a pixel action on an unlabelled region in mypaint/g)).toHaveLength(2);
    expect(flow).toContain("typing in gedit");
    // A sub-second pause is pacing, not a step; every other event is a step of its own under one (absent) intent.
    expect(compiled.steps.total).toBe(7);
    // One binding, for the one element, unverified, keyed by its application.
    expect(compiled.proposal.bindings.map((one) => one.id)).toEqual(["proposed.gedit.save-button"]);
    const entry = compiled.proposal.bindings[0]!.entries[0]!;
    expect(entry.verified).toBe(false);
    expect(entry.context).toMatchObject({ platform: "desktop", pattern: "gedit" });
    expect(entry.fingerprint.box).toEqual([0, 0, 0, 0]);
    expect(entry.candidates[0]).toMatchObject({ by: "role", role: "button", name: "Save" });
  });

  // W3B-63: a click in a page carries its URL and no application; its binding is the web's, by the URL's path.
  it("keys a page's element by its URL's path, on the web", () => {
    const compiled = compileTrajectory(
      [{ ...input(1, { type: "click", element: { role: "button", name: "Save" } }), url: "http://127.0.0.1:4000/pixels?x=1" } as TrajectoryLine],
      { now: "2026-10-14T00:00:00.000Z" },
    );
    expect(compiled.proposal.flow).toMatch(/^ {2}Click the Save button$/m);
    expect(compiled.proposal.bindings.map((one) => one.id)).toEqual(["proposed.pixels.save-button"]);
    expect(compiled.proposal.bindings[0]!.entries[0]!.context).toMatchObject({ platform: "web", pattern: "/pixels" });
  });

  /*
   * W3B-64: a key became `Press the "Tab" key`, which no sentence pattern
   * matches (E_NO_MATCH), so every promoted key was a line to write.
   */
  it("makes a named key or a shortcut a Press step the grammar takes, and a run of keys a line to write", () => {
    const compiled = compileTrajectory(
      [
        input(1, { type: "key", keys: "Tab", application: "chrome" }),
        input(2, { type: "key", keys: "ctrl+s", application: "gedit" }),
        input(3, { type: "key", keys: "Escape" }),
        input(4, { type: "key", keys: "ctrl+a Delete", application: "gedit" }),
        input(5, { type: "key", keys: "Tab", repeat: 3, application: "chrome" }),
        { seq: 6, at: "2026-10-14T00:00:06.000Z", call: "act", args: { action: "press", args: { key: "Enter" } } } as TrajectoryLine,
      ],
      { now: "2026-10-14T00:00:00.000Z", storyName: "Keys" },
    );
    expect(compiled.proposal.story?.steps.map((one) => one.text)).toEqual(['Press "Tab"', 'Press "ctrl+s"', 'Press "Escape"', 'Press "Enter"']);
    expect(compiled.steps).toMatchObject({ total: 6, compiled: 4 });
    expect(compiled.proposal.flow).not.toContain("E_NO_MATCH");
    expect(compiled.proposal.flow).toContain('keys "ctrl+a Delete" in gedit: one Press step says one key or shortcut');
    expect(compiled.proposal.flow).toContain('"Tab" pressed 3 times in chrome: one Press step says one key or shortcut');
  });

  // W4-33: a three-key chord carried `+shift+`, the retired `+action+` sigil's shape, and became a line to write.
  it("makes a three-key chord a Press step, not a line to write", () => {
    const compiled = compileTrajectory(
      [
        input(1, { type: "key", keys: "ctrl+shift+t", application: "chrome" }),
        input(2, { type: "key", keys: "ctrl+alt+Delete" }),
        { ...input(3, { type: "key", keys: "ctrl+shift+Tab" }), url: "https://example.test/form" } as TrajectoryLine,
      ],
      { now: "2026-10-14T00:00:00.000Z", storyName: "Chords" },
    );
    expect(compiled.proposal.story?.steps.map((one) => one.text)).toEqual(['Press "ctrl+shift+t"', 'Press "ctrl+alt+Delete"', 'Press "Control+Shift+Tab"']);
    expect(compiled.steps).toMatchObject({ total: 3, compiled: 3 });
    expect(compiled.review).toEqual([]);
    expect(compiled.proposal.flow).not.toContain("E_SIGIL");
  });

  /*
   * W3B-64's open part: a key pressed in a page was promoted by the name the
   * agent sent, an X keysym or an alias (`Return`, `BackSpace`, `ctrl+s`),
   * which a web replay's keyboard does not know. A page's key is written by
   * the name a page's keyboard presses for it, and a key a page's keyboard
   * does not have is a line to write, not a step its replay refuses.
   */
  it("writes a key pressed in a page by the page keyboard's name, and one a page has not as a line to write", () => {
    const page = (seq: number, keys: string): TrajectoryLine => ({ ...input(seq, { type: "key", keys }), url: "https://example.test/form" }) as TrajectoryLine;
    const compiled = compileTrajectory(
      [page(1, "Return"), page(2, "BackSpace"), page(3, "ctrl+s"), page(4, "Page_Up"), page(5, "KP_Enter"), page(6, "shift+Tab"), page(7, "F13"), page(8, "XF86AudioMute")],
      { now: "2026-10-14T00:00:00.000Z", storyName: "Page keys" },
    );
    expect(compiled.proposal.story?.steps.map((one) => one.text)).toEqual([
      'Press "Enter"',
      'Press "Backspace"',
      'Press "Control+s"',
      'Press "PageUp"',
      'Press "NumpadEnter"',
      'Press "Shift+Tab"',
    ]);
    expect(compiled.proposal.flow).toContain('the key "F13": a page\'s keyboard has no such key');
    expect(compiled.proposal.flow).toContain('the key "XF86AudioMute": a page\'s keyboard has no such key');
  });

  it("says a failed event failed, and folds nothing into the step before", () => {
    const compiled = compileTrajectory(
      [
        input(1, { type: "click", application: "gedit", element: save }, "save it"),
        { ...input(2, { type: "click", application: "gedit", element: save }, "save it"), error: "The helper stopped answering." },
      ],
      { now: "2026-10-14T00:00:00.000Z" },
    );
    expect(compiled.steps.total).toBe(2);
    expect(compiled.proposal.flow).toContain("a click in gedit that failed: The helper stopped answering.");
  });
});
