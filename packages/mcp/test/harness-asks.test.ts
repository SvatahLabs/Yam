/**
 * Yam as an extension of the harness (the owner's requirement of 2026-11-09;
 * common.md D1–D5, D7; interface I1–I3), as an MCP client meets it.
 *
 * A client that can show its person a form is asked there when a call needs
 * the person's permission: the broker holds the call, and this server puts
 * the request to the person in a form. Their answer counts as theirs — once,
 * until the agent disconnects, or no with a reason — and the server's own
 * code sends it; no tool can. Cancelling the form sends nothing, so the
 * request waits for Yam's window. Whoever answers first wins: an answer in
 * Yam ends the held call and withdraws the form.
 *
 * Each case runs against a broker of its own, in a state directory and a
 * registry of its own (PA-21), as `asking.test.ts` does. The agent declares
 * HTTP, which has no host to lend (design §3.5). Every ask is to start a
 * program (`program.start`), never to drive this computer's display.
 */
import { afterEach, describe, expect, it } from "vitest";
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { ElicitRequestSchema, LoggingMessageNotificationSchema, type ClientCapabilities, type ElicitResult } from "@modelcontextprotocol/sdk/types.js";
import { connectToBroker } from "@svatah/yam";
import { HARNESS_FORM, HARNESS_REQUEST_FORM, asksInTerminal, buildMcpServer, buildSkew, canAskHarness, harnessAnswerOf, harnessForm, harnessPrompt, harnessQuestion, mcpBuild, stopLine } from "../src/server.js";
import { HANDOVER_KEEPS, HANDOVER_PERMISSIONS, HANDOVER_WORDS, SENSITIVE_APPLICATIONS, TERMINAL_NOTE } from "@svatah/yam-contract";
import { endWithThisProcess } from "./fixtures/ends-with.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, "..", "..", "..");
const CLI = join(ROOT, "packages", "cli", "dist", "bin.js");
const RUN_IN_PTY = join(ROOT, "packages", "surface-control", "test", "fixtures", "run-in-pty.py");
const io = { out: () => undefined, err: () => undefined };
const posix = process.platform === "linux" || process.platform === "darwin";
/** How long the broker holds a call for the person in the harness here (I4: two minutes as shipped). */
const HARNESS_WAIT_MS = 6_000;

/* ── a broker of this case's own ─────────────────────────────────────────── */

const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const one of cleanups.splice(0).reverse()) await one();
});

let registry = "";

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function freshBroker(): Promise<void> {
  const state = mkdtempSync(join(tmpdir(), "yam-harness-asks-"));
  registry = join(state, "registry");
  const names = ["YAM_BROKER_STATE_DIR", "YAM_BROKER_ASK_WAIT_MS", "YAM_BROKER_HARNESS_WAIT_MS"] as const;
  const before = names.map((name) => [name, process.env[name]] as const);
  process.env["YAM_BROKER_STATE_DIR"] = state;
  // Ended with this file's process, or with the run, however either ends (W4-80).
  endWithThisProcess({ stateDir: state });
  process.env["YAM_BROKER_ASK_WAIT_MS"] = String(HARNESS_WAIT_MS);
  process.env["YAM_BROKER_HARNESS_WAIT_MS"] = String(HARNESS_WAIT_MS);
  const broker = await connectToBroker(io, { registry });
  cleanups.push(async () => {
    try {
      process.kill(broker.pid, "SIGTERM");
    } catch {
      // Gone already.
    }
    // A broker writes its access folder as it ends: removing it first failed with ENOTEMPTY under load.
    for (const until = Date.now() + 5_000; Date.now() < until && alive(broker.pid); ) await new Promise((done) => setTimeout(done, 50));
    rmSync(state, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    for (const [name, value] of before) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  });
}

/* ── the agent, its client, and the person in its harness ──────────────────── */

type Answer = {
  status?: string;
  error?: { code?: string; message?: string; retryable?: boolean; next?: { kind?: string; sentence?: string; request?: string }; details?: { accessRequest?: { id: string } } };
  result?: { sessionId?: string };
  access?: { request: string; decision: string };
};
type Shown = { mode?: string; message: string; requestedSchema?: unknown; aborted: () => boolean };
/** What the person in the harness does with a form: an answer now, or one once `release` is called. */
type Person = (shown: Shown, signal: AbortSignal) => ElicitResult | Promise<ElicitResult>;

async function agent(name: string, person: Person | undefined, capabilities: ClientCapabilities = { elicitation: { form: {} } }) {
  const built = await buildMcpServer({ sessionId: `harness-${name}-${Date.now()}`, transport: "http", io, brokerRegistry: registry });
  const client = new Client({ name, version: "0" }, { capabilities: person === undefined ? {} : capabilities });
  const shown: Shown[] = [];
  if (person !== undefined) {
    client.setRequestHandler(ElicitRequestSchema, async (request, extra) => {
      const one: Shown = { ...(request.params as { mode?: string; message: string; requestedSchema?: unknown }), aborted: () => extra.signal.aborted };
      shown.push(one);
      return await person(one, extra.signal);
    });
  }
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await Promise.all([built.server.connect(serverSide), client.connect(clientSide)]);
  cleanups.push(async () => {
    await client.close().catch(() => undefined);
    await built.close();
  });
  const tool = async (tool: string, args: Record<string, unknown>): Promise<Answer> => {
    const result = (await client.callTool({ name: tool, arguments: args }, undefined, { timeout: 60_000 })) as { content: Array<{ type: string; text?: string }> };
    return JSON.parse(result.content.find((one) => one.type === "text")?.text ?? "{}") as Answer;
  };
  return { tool, shown, client, server: built.server };
}

const start = (program: string) => ({ app: program, adapter: "process" });
const answered = (answer: string, reason?: string): ElicitResult => ({ action: "accept", content: { answer, ...(reason === undefined ? {} : { reason }) } });

async function statusOf(asker: Awaited<ReturnType<typeof agent>>, id: string): Promise<string | undefined> {
  const status = (await asker.tool("access_status", {})) as unknown as { requests?: Array<{ id: string; status: string }> };
  return status.requests?.find((one) => one.id === id)?.status;
}

/** `yam access watch` in a terminal of its own, kept open, with keys to press: Yam's own person view. */
async function watching(): Promise<{ press: (key: string) => void; seen: (text: string) => Promise<void> }> {
  const child: ChildProcessWithoutNullStreams = spawn("python3", ["-I", RUN_IN_PTY, process.execPath, CLI, "access", "watch", "--registry", registry], { stdio: "pipe" });
  let out = "";
  child.stdout.on("data", (chunk) => (out += String(chunk)));
  child.stderr.on("data", (chunk) => (out += String(chunk)));
  cleanups.push(async () => {
    child.stdin.write("q");
    child.stdin.end();
    await new Promise((done) => {
      const timer = setTimeout(() => {
        child.kill("SIGKILL");
        done(undefined);
      }, 3_000);
      child.on("exit", () => {
        clearTimeout(timer);
        done(undefined);
      });
    });
  });
  const seen = async (text: string): Promise<void> => {
    for (const until = Date.now() + 15_000; !out.includes(text); ) {
      if (Date.now() > until) throw new Error(`yam access watch never showed "${text}":\n${out}`);
      await new Promise((done) => setTimeout(done, 50));
    }
  };
  await seen("Watching for requests");
  return { press: (key) => {
      child.stdin.write(key);
      // An answer that allows waits for Return, at least 500 ms after its key (YB-57); `n` answers alone.
      if (/^[otAhN]$/.test(key)) setTimeout(() => child.stdin.write("\r"), 700);
    }, seen };
}

/* ── what the server says and reads, without a broker ─────────────────────── */

describe("the harness's form (D1, D2)", () => {
  it("is offered to a client that declared form elicitation, or a bare elicitation, and to no other", () => {
    expect(canAskHarness({ elicitation: { form: {} } })).toBe(true);
    expect(canAskHarness({ elicitation: { form: {}, url: {} } })).toBe(true);
    expect(canAskHarness({ elicitation: {} })).toBe(true);
    expect(canAskHarness({ elicitation: { url: {} } })).toBe(false);
    expect(canAskHarness({})).toBe(false);
    expect(canAskHarness(undefined)).toBe(false);
  });

  it("offers a handover first, then once, this ask until it disconnects, or no, with titles, and an optional reason: never always, never a time (D2)", () => {
    expect(HARNESS_FORM.required).toEqual(["answer"]);
    expect(HARNESS_FORM.properties.answer.oneOf).toEqual([
      { const: "handover", title: "Hand over: let the agent use this computer until it disconnects" },
      { const: "once", title: "Allow once" },
      { const: "session", title: "Allow until it disconnects (this ask only)" },
      { const: "deny", title: "Deny" },
    ]);
    // Named for the agent the client is.
    expect(harnessForm("call", "claude-code").properties.answer.oneOf[0]).toEqual({ const: "handover", title: "Hand over: let claude-code use this computer until it disconnects" });
    expect(HARNESS_FORM.properties.reason).toMatchObject({ type: "string", maxLength: 200 });
    expect(Object.keys(HARNESS_FORM.properties).sort()).toEqual(["answer", "reason"]);
  });

  it("says what the call would do, its risk and why, and labels the agent's reason as its own words (HX-04)", () => {
    const message = harnessQuestion(
      {
        asks: [
          { permission: "web.open", scope: ["https://example.com"] },
          { permission: "program.start", scope: ["bash"] },
        ],
        preview: ["start bash"],
        risk: "high",
        reason: { text: "run the build", by: "agent" } as never,
        expiresAt: "2026-11-09T10:00:00.000Z",
      },
      "claude-code",
    );
    expect(message).toBe(
      [
        'The agent "claude-code" asks to do this on your computer, through Yam:',
        "  • start bash",
        stopLine(),
        "",
        "Risk: high, because a program it starts can do anything your account can.",
        "The agent's reason, in its own words: “run the build”",
        "",
        `Hand over lets claude-code, until it disconnects and without asking again: ${HANDOVER_WORDS.join("; ")}. ${HANDOVER_KEEPS}`,
        "",
        "Hand it over, allow it once, allow it until the agent disconnects, or deny it.",
      ].join("\n"),
    );
    // For a person new to Yam: no request id, and no timestamp (HX-04).
    expect(message).not.toMatch(/ar_|\d{4}-\d{2}-\d{2}T/);
    // A broker that named the request alone: the message says only that.
    expect(harnessQuestion(undefined, "")).toMatch(
      /^An agent asks for your permission to use this computer through Yam, and Yam did not say for what\.\nTo stop it at any time, press .*, or Stop every agent in Yam\.\n\nHand over lets the agent, until it disconnects .*\n\nHand it over, allow it once, allow it until the agent disconnects, or deny it\.$/s,
    );
    // An agent's own request has no call to allow once (HX-01).
    expect(harnessQuestion(undefined, "", { once: false })).toMatch(/Hand it over, allow it until the agent disconnects, or deny it\.$/);
  });

  it("says what allowing a click grants: seeing, clicking and typing in that application (T2's note)", () => {
    const ask = {
      asks: [
        { permission: "screen.view" as const, scope: ["TextEdit"] },
        { permission: "input.pointer" as const, scope: ["TextEdit"] },
        { permission: "input.keyboard" as const, scope: ["TextEdit"] },
      ],
      preview: ["click in TextEdit"],
      risk: "high" as const,
      expiresAt: "2026-11-09T10:00:00.000Z",
      bundled: true as const,
    };
    expect(harnessQuestion(ask, "claude-code")).toContain(`  • click in TextEdit\n${stopLine()}\nAllowing it lets it see, click and type in TextEdit.\n`);
    // Asked for one of the three, not bundled: allowing grants all three, and it says so.
    expect(harnessQuestion({ ...ask, asks: [ask.asks[0]!], bundled: undefined } as never, "claude-code")).toContain("Allowing it lets it see, click and type in TextEdit.");
    // Bundled with only the pointer missing: just that.
    expect(harnessQuestion({ ...ask, asks: [ask.asks[1]!] }, "claude-code")).toContain("Allowing it lets it click in TextEdit.");
    // A whole display is no application (W3B-05): seeing it is all, and no bundle line.
    expect(harnessQuestion({ ...ask, asks: [{ permission: "screen.view" as const, scope: ["display:primary"] }], preview: ["see everything on your screen"] }, "claude-code")).not.toContain("Allowing it lets it");
  });

  it("for a request for a handover, lists everything it gives in one form, answered by a handover or no (D2)", () => {
    const message = harnessQuestion(
      {
        asks: HANDOVER_PERMISSIONS.map((permission) => ({ permission, scope: ["*"] })),
        preview: [`use this computer until it disconnects: ${HANDOVER_WORDS.join("; ")}`],
        risk: "high",
        reason: { text: "fix the build in Xcode", by: "agent" } as never,
        expiresAt: "2026-11-09T10:00:00.000Z",
        handover: true,
      },
      "claude-code",
    );
    expect(message.split("\n").slice(0, 3)).toEqual(['The agent "claude-code" asks you to hand this computer over to it, through Yam, until it disconnects.', stopLine(), "It could then, without asking again:"]);
    for (const line of HANDOVER_WORDS) expect(message).toContain(`  • ${line}\n`);
    expect(message).toContain(HANDOVER_KEEPS);
    // What a handover still asks about, in plain words (YB-31): it reaches the shell, and the rest of the sensitive set is asked.
    expect(message).toContain(
      // Yam 0.2.13 ("Narrow: settings + passwords"): only the ask set and the person's own browser are still asked.
      "System Settings, password managers and joining your own browser are still asked about, one by one; Yam's own windows, the terminal Yam's views run in and anything switched off or on the never-allowed list stay out of reach; Stop ends the handover at once, and Yam records everything done under it.",
    );
    expect(message).toContain("The agent's reason, in its own words: “fix the build in Xcode”");
    expect(message).toMatch(/Hand it over until the agent disconnects, or deny it\.$/);
    expect(harnessForm("handover", "claude-code").properties.answer.oneOf).toEqual([
      { const: "handover", title: "Hand over: let claude-code use this computer until it disconnects" },
      { const: "deny", title: "Deny" },
    ]);
  });

  /*
   * YB-20. While an agent drove the screen the person could not see how to
   * stop it; the form is the one moment they read anything, so every form
   * says it, in the stop keys' names on this system.
   */
  it("says in every form how to stop the agent, with this system's stop keys (YB-20)", () => {
    expect(stopLine("darwin")).toBe("To stop it at any time, press Control-Option-Shift-Escape, or Stop every agent in Yam.");
    expect(stopLine("linux")).toBe("To stop it at any time, press Ctrl+Alt+Shift+Esc, or Stop every agent in Yam.");
    expect(stopLine("win32")).toBe("To stop it at any time, press Ctrl+Alt+Shift+Esc, or Stop every agent in Yam.");
    const call = { asks: [{ permission: "program.start" as const, scope: ["bash"] }], preview: ["start bash"], risk: "high" as const, expiresAt: "2026-11-09T10:00:00.000Z" };
    const handover = { ...call, asks: HANDOVER_PERMISSIONS.map((permission) => ({ permission, scope: ["*"] })), preview: ["use this computer"], handover: true as const };
    for (const message of [harnessQuestion(call, "claude-code"), harnessQuestion(call, "claude-code", { once: false }), harnessQuestion(handover, "claude-code"), harnessQuestion(undefined, "")]) {
      // In the first three lines, which is all Claude Code shows of a form until it is opened (YB-25); said once.
      expect(message.split("\n").slice(0, 3)).toContain(stopLine());
      expect(message.split(stopLine()).length).toBe(2);
      expect(message).toMatch(/or deny it\.$/);
    }
  });

  /*
   * YB-19, YB-21. The owner twice answered a form that asked to see, click
   * and type in "a window not shared with you"; it was iTerm2, which a
   * handover never covers, and answering let the agent type into it without
   * their knowing. The broker names the sensitive kind; the form says it
   * before the risk line, one line per kind.
   */
  it("names each sensitive kind of application the ask would act in, before the risk line (YB-19, YB-21)", () => {
    const ask = {
      asks: [{ permission: "input.keyboard" as const, scope: ["a window not shared with you"] }],
      preview: ["type in a window not shared with you"],
      risk: "high" as const,
      expiresAt: "2026-11-09T10:00:00.000Z",
      sensitive: ["terminals"],
    };
    // The broker's field, whichever build of its types this compiles against.
    const kinds = (sensitive: string[]) => ({ ...ask, sensitive });
    const lines = harnessQuestion(ask, "claude-code").split("\n");
    // Yam 0.2.13: a handover covers a terminal now, so the line says what it is and no longer that a handover leaves it out.
    const terminal = "It would act in a terminal, where what is typed runs as commands; every answer here except Deny lets it act there.";
    expect(lines).toContain(terminal);
    expect(lines[lines.indexOf(terminal) + 1]).toMatch(/^Risk: high/);
    // One line per kind, each said once; every kind in the sensitive set has words, and one Yam does not know gets the plain line.
    for (const category of SENSITIVE_APPLICATIONS.map((one) => one.category)) {
      const said = harnessQuestion(kinds([category, category]), "claude-code");
      const line = said.split("\n").filter((one) => one.startsWith("It would act in "));
      expect(line, category).toHaveLength(1);
      expect(line[0], category).toMatch(/every answer here except Deny lets it act there\.$/);
      expect(line[0], category).not.toMatch(/keeps out of a handover/);
    }
    // A handover reaches the operating system's shell (YB-31): its line says nothing a handover leaves out.
    expect(harnessQuestion(kinds(["operating system shell"]), "claude-code").split("\n")).toContain(
      "It would act in the system's own controls, such as Spotlight, the Dock or the Start menu, which can open any application; every answer here except Deny lets it act there.",
    );
    const both = harnessQuestion(kinds(["terminals", "browsers", "something new"]), "claude-code").split("\n").filter((one) => one.startsWith("It would act in "));
    expect(both).toHaveLength(3);
    expect(both[2]).toBe("It would act in an application Yam keeps out of a handover, because acting in it can reach far beyond it. Every answer here except Deny lets it act there.");
    // In a request for a handover too.
    expect(harnessQuestion({ ...ask, handover: true }, "claude-code")).toContain(terminal);
    // None named, or none readable from an older broker: no such line.
    for (const sensitive of [undefined, [], "terminals", [3, ""]]) {
      expect(harnessQuestion({ ...ask, sensitive } as never, "claude-code"), JSON.stringify(sensitive)).not.toContain("It would act in ");
    }
  });

  /*
   * YB-25 (UAT 2 of c80b81c7, rows 3 and 5). Under a handover, the owner's
   * form for typing into iTerm2 showed "type into a window not shared with
   * you: “echo hi”" and "… (+10 more lines)": Claude Code shows a form's
   * first three lines, each cut at the terminal's width, until it is opened.
   * The terminal note sat below them, and Hand over was the first answer.
   * Now the three lines name the terminal, say what typing there means and
   * that a handover does not cover it, and how to stop; Deny comes first and
   * is the default, and Hand over is not offered.
   */
  it("in a terminal, says what, where, what it means and how to stop in its first three lines, and defaults to Deny with no handover (YB-25)", () => {
    // What the broker hands the server for the owner's row 5, as display-decided's YB-25 case reads it.
    const ask = {
      asks: [
        { permission: "screen.view" as const, scope: ["your terminal (iTerm2)"] },
        { permission: "input.pointer" as const, scope: ["your terminal (iTerm2)"] },
        { permission: "input.keyboard" as const, scope: ["your terminal (iTerm2)"] },
      ],
      preview: ["type into your terminal (iTerm2): “echo hi”", TERMINAL_NOTE],
      risk: "high" as const,
      expiresAt: "2026-11-11T10:40:00.000Z",
      bundled: true as const,
      sensitive: ["terminals"],
    };
    const message = harnessQuestion(ask, "claude-code");
    expect(message.split("\n").slice(0, 3)).toEqual([
      'The agent "claude-code" asks to type into your terminal (iTerm2): “echo hi”',
      "Your terminal has the keyboard, so it would land there and run as commands, as you.",
      stopLine(),
    ]);
    expect(message).not.toContain("not shared with you");
    // Every step it would take, below, without the note again; no handover is offered, and Deny is said first.
    expect(message).toContain("All it would do, through Yam:\n  • type into your terminal (iTerm2): “echo hi”\nAllowing it lets it see, click and type in your terminal (iTerm2).\n");
    expect(message.split(TERMINAL_NOTE).length).toBe(2);
    expect(message).not.toMatch(/Hand over|Hand it over/);
    expect(message).toMatch(/\nDeny it \(the default\), allow it once, or allow it until the agent disconnects\.$/);
    expect(harnessQuestion(ask, "claude-code", { once: false })).toMatch(/\nDeny it \(the default\), or allow it until the agent disconnects\.$/);
    // The form: Deny first and the default; no handover.
    const form = harnessForm("call", "claude-code", { terminal: true });
    expect(form.properties.answer.oneOf).toEqual([
      { const: "deny", title: "Deny" },
      { const: "once", title: "Allow once" },
      { const: "session", title: "Allow until it disconnects: it may see, click and type in your terminal without asking" },
    ]);
    expect(form.properties.answer).toMatchObject({ default: "deny" });
    expect(harnessForm("request", "claude-code", { terminal: true }).properties.answer.oneOf.map((one) => one.const)).toEqual(["deny", "session"]);
    // Known by what the broker read in front, not by the words: the same preview with no category is an ordinary form.
    expect(asksInTerminal(ask)).toBe(true);
    expect(asksInTerminal({ ...ask, sensitive: undefined } as never)).toBe(false);
    expect(asksInTerminal({ ...ask, sensitive: ["browsers"] })).toBe(false);
    expect(harnessForm("call", "claude-code").properties.answer).not.toHaveProperty("default");
    // With the keyboard elsewhere, the broker's first line is what Yam does itself: the guest's
    // live run read "asks to Yam puts the keyboard back in your terminal (xterm), then types".
    const refocus = { ...ask, preview: ["Yam puts the keyboard back in your terminal (iTerm2), then types", ...ask.preview] };
    const back = harnessQuestion(refocus, "claude-code");
    expect(back.split("\n").slice(0, 3)).toEqual(message.split("\n").slice(0, 3));
    expect(back).toContain("  • type into your terminal (iTerm2): “echo hi”\nYam puts the keyboard back in your terminal (iTerm2) first.\n");
    expect(back).not.toMatch(/asks to Yam|• Yam /);
    const ordinary = harnessQuestion({ ...refocus, asks: [{ permission: "input.keyboard" as const, scope: ["gedit"] }], preview: ["Yam puts the keyboard back in gedit, then types", "type into gedit: “hi”"], sensitive: undefined } as never, "claude-code");
    expect(ordinary.split("\n").slice(0, 2)).toEqual(['The agent "claude-code" asks to do this on your computer, through Yam:', "  • type into gedit: “hi”"]);
    expect(ordinary).toContain("Yam puts the keyboard back in gedit first.");
    // An older broker that masked it still gets the terminal's form, by its category.
    const masked = { ...ask, asks: [{ permission: "input.keyboard" as const, scope: ["a window not shared with you"] }], preview: ["type into a window not shared with you: “echo hi”"] };
    expect(harnessQuestion(masked, "claude-code").split("\n").slice(0, 2)).toEqual(['The agent "claude-code" asks to act in a terminal on your computer, through Yam.', TERMINAL_NOTE]);
  });

  /*
   * YB-30. The owner's cmd+space landed in iTerm2, which had the keyboard,
   * and the form asked whether the agent may press it in their terminal. It
   * did not say why the terminal came into it, nor what "Allow until it
   * disconnects" gives: seeing, clicking and typing in that terminal, for the
   * rest of the connection, was said below the three lines Claude Code shows.
   * Unsure, the owner moved off Deny to that answer. Now the second line says
   * the terminal has the keyboard, and the answer's own title, which Claude
   * Code shows whole, says what it gives in the terminal by name.
   */
  it("in a terminal, says it is asked because the terminal has the keyboard, and the answer that lasts says what it gives there (YB-30)", () => {
    const ask = {
      asks: [
        { permission: "screen.view" as const, scope: ["your terminal (iTerm2)"] },
        { permission: "input.keyboard" as const, scope: ["your terminal (iTerm2)"] },
      ],
      preview: ["press cmd+space in your terminal (iTerm2)", TERMINAL_NOTE],
      risk: "high" as const,
      expiresAt: "2026-11-11T10:40:00.000Z",
      bundled: true as const,
      sensitive: ["terminals"],
    };
    expect(harnessQuestion(ask, "claude-code").split("\n").slice(0, 3)).toEqual([
      'The agent "claude-code" asks to press cmd+space in your terminal (iTerm2)',
      "Your terminal has the keyboard, so it would land there and run as commands, as you.",
      stopLine(),
    ]);
    const lasting = "Allow until it disconnects: it may see, click and type in your terminal (iTerm2) without asking";
    expect(harnessForm("call", "claude-code", { terminal: true, terminalName: "iTerm2" }).properties.answer.oneOf).toEqual([
      { const: "deny", title: "Deny" },
      { const: "once", title: "Allow once" },
      { const: "session", title: lasting },
    ]);
    // What reaches Claude Code for this ask: the message, and the form with Deny first and the default.
    const prompt = harnessPrompt(ask, "claude-code", { once: true });
    expect(prompt.message).toBe(harnessQuestion(ask, "claude-code", { once: true }));
    expect(prompt.requestedSchema.properties.answer.oneOf.map((one) => one.title)).toEqual(["Deny", "Allow once", lasting]);
    expect(prompt.requestedSchema.properties.answer).toMatchObject({ default: "deny" });
    // An agent's own request, with no call held: Deny, or until it disconnects, said the same way.
    expect(harnessPrompt(ask, "claude-code", { once: false }).requestedSchema.properties.answer.oneOf).toEqual([
      { const: "deny", title: "Deny" },
      { const: "session", title: lasting },
    ]);
    // Anywhere else the answer that lasts keeps its words, and a handover keeps its own.
    const gedit = { ...ask, asks: [{ permission: "input.keyboard" as const, scope: ["gedit"] }], preview: ["type into gedit: “hi”"], sensitive: undefined } as never;
    expect(harnessPrompt(gedit, "claude-code", { once: true }).requestedSchema).toEqual(harnessForm("call", "claude-code"));
    expect(harnessPrompt({ ...ask, handover: true } as never, "claude-code", { once: true }).requestedSchema).toEqual(harnessForm("handover", "claude-code"));
    expect(harnessPrompt(undefined, "claude-code", { once: false }).requestedSchema).toEqual(harnessForm("request", "claude-code"));
  });

  it("offers no handover for live view, in the form or the message: the owner, asked for a clip, gave the whole computer", () => {
    const ask = {
      asks: [{ permission: "screen.live" as const, scope: ["Safari"] }],
      preview: ["see Safari live for a few seconds at a time"],
      risk: "high" as const,
      expiresAt: "2026-12-29T19:00:00.000Z",
    };
    const answers = (once: boolean) => harnessPrompt(ask as never, "claude-code", { once }).requestedSchema.properties.answer.oneOf.map((one) => one.const);
    expect(answers(true)).toEqual(["once", "session", "deny"]);
    expect(answers(false)).toEqual(["session", "deny"]);
    expect(harnessQuestion(ask as never, "claude-code")).not.toMatch(/hand (it )?over/i);
    expect(harnessQuestion(ask as never, "claude-code")).toMatch(/\nAllow it once, allow it until the agent disconnects, or deny it\.$/);
    expect(harnessQuestion(ask as never, "claude-code", { once: false })).toMatch(/\nAllow it until the agent disconnects, or deny it\.$/);
  });

  it("offers an agent's own request a handover, until it disconnects, or no: no call is held on it to allow once (HX-01)", () => {
    expect(HARNESS_REQUEST_FORM.properties.answer.oneOf).toEqual([
      { const: "handover", title: "Hand over: let the agent use this computer until it disconnects" },
      { const: "session", title: "Allow until it disconnects (this ask only)" },
      { const: "deny", title: "Deny" },
    ]);
    expect(HARNESS_REQUEST_FORM.properties.reason).toEqual(HARNESS_FORM.properties.reason);
  });

  it("sends accept's answer and reason, and nothing for a decline, a cancel or an answer it did not offer (0.2.10: a decline is not the form's Deny)", () => {
    expect(harnessAnswerOf({ action: "accept", content: { answer: "once" } })).toEqual({ answer: "once" });
    expect(harnessAnswerOf({ action: "accept", content: { answer: "handover" } })).toEqual({ answer: "handover" });
    expect(harnessAnswerOf({ action: "accept", content: { answer: "session", reason: "  " } })).toEqual({ answer: "session" });
    expect(harnessAnswerOf({ action: "accept", content: { answer: "deny", reason: "not now" } })).toEqual({ answer: "deny", reason: "not now" });
    expect(harnessAnswerOf({ action: "decline" })).toBeUndefined();
    expect(harnessAnswerOf({ action: "decline", content: { answer: "deny" } })).toBeUndefined();
    expect(harnessAnswerOf({ action: "cancel" })).toBeUndefined();
    expect(harnessAnswerOf(undefined)).toBeUndefined();
    for (const content of [{ answer: "always" }, { answer: "until 2030" }, { approve: true }, { answer: "once", reason: "x".repeat(201) }, { answer: "once", reason: 3 }]) {
      expect(harnessAnswerOf({ action: "accept", content }), JSON.stringify(content)).toBeUndefined();
    }
  });
});

describe("which build it is (D7)", () => {
  it("says its version and commit in its server info and at the end of its instructions", async () => {
    const own = mcpBuild();
    expect(own.version).toMatch(/^\d+\.\d+\.\d+/);
    const built = await buildMcpServer({ sessionId: `build-${Date.now()}`, io, build: { version: "9.8.7", commit: "abc1234" } });
    const client = new Client({ name: "reader", version: "0" });
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await Promise.all([built.server.connect(serverSide), client.connect(clientSide)]);
    cleanups.push(async () => {
      await client.close().catch(() => undefined);
      await built.close();
    });
    expect(client.getServerVersion()).toMatchObject({ name: "yam", version: "9.8.7" });
    expect(client.getInstructions()).toMatch(/ Yam MCP 9\.8\.7 \(abc1234\)\.$/);
  });

  it("warns when the broker is another build, and says nothing when it is this one", () => {
    const mine = { version: "0.2.0", commit: "abc1234" };
    expect(buildSkew(mine, { version: "0.2.0", commit: "abc1234" })).toBeUndefined();
    expect(buildSkew(mine, { version: "0.2.0", commit: "unknown" })).toBeUndefined();
    expect(buildSkew(mine, { version: "0.2.0", commit: "def5678" })).toContain("the Yam broker it reached is 0.2.0 (def5678)");
    expect(buildSkew(mine, { version: "0.3.0", commit: "abc1234" })).toContain("0.3.0");
    expect(buildSkew(mine, {})).toContain("an older build");
  });

  it.skipIf(!posix)("tells the client's log, and starts the first tool result after it with the warning, once", async () => {
    await freshBroker();
    const built = await buildMcpServer({ sessionId: `skew-${Date.now()}`, transport: "http", io, brokerRegistry: registry, build: { version: "0.0.1", commit: "0000000" } });
    const client = new Client({ name: "skewed", version: "0" });
    const logged: string[] = [];
    client.setNotificationHandler(LoggingMessageNotificationSchema, (notification) => {
      logged.push(String(notification.params.data));
    });
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await Promise.all([built.server.connect(serverSide), client.connect(clientSide)]);
    cleanups.push(async () => {
      await client.close().catch(() => undefined);
      await built.close();
    });
    const first = (await client.callTool({ name: "access_status", arguments: {} })) as { content: Array<{ type: string; text?: string }> };
    expect(first.content[0]?.text).toMatch(/^Warning: this Yam MCP server is 0\.0\.1 \(0000000\), and the Yam broker it reached is /);
    expect(JSON.parse(first.content[1]!.text!)).toHaveProperty("requests");
    const second = (await client.callTool({ name: "access_status", arguments: {} })) as { content: Array<{ type: string; text?: string }> };
    expect(second.content[0]?.text).not.toContain("Warning");
    for (const until = Date.now() + 2_000; logged.length === 0 && Date.now() < until; ) await new Promise((done) => setTimeout(done, 25));
    expect(logged.join("\n")).toContain("Warning: this Yam MCP server is 0.0.1 (0000000)");
  }, 60_000);
});

/* ── the person in the harness, against a real broker ──────────────────────── */

describe.skipIf(!posix)("asking the person in the harness (D1–D5)", () => {
  it("shows the person a form, while the call is held, saying what the call would do", async () => {
    await freshBroker();
    let heldWhileShown = false;
    const asker = await agent("shows", () => {
      heldWhileShown = true;
      return { action: "cancel" };
    });
    await asker.tool("surface_connect", start("bash"));
    expect(asker.shown).toHaveLength(1);
    expect(heldWhileShown).toBe(true);
    const [form] = asker.shown;
    expect(form!.mode ?? "form").toBe("form");
    expect(form!.requestedSchema).toEqual(harnessForm("call", "shows"));
    expect(form!.message).toContain('The agent "shows" asks to do this on your computer, through Yam:');
    expect(form!.message).toContain("start bash");
    expect(form!.message).toContain("Risk: high, because a program it starts can do anything your account can.");
    expect(form!.message).not.toMatch(/ar_|\d{4}-\d{2}-\d{2}T/);
  }, 60_000);

  it("lets the call through on once, and asks again for the same call after", async () => {
    await freshBroker();
    const asker = await agent("once", () => answered("once"));
    const through = await asker.tool("surface_connect", start("bash"));
    expect(through.status, JSON.stringify(through)).toBe("succeeded");
    expect(through.access?.decision).toBe("approved");
    await asker.tool("surface_close", { session: through.result!.sessionId });
    expect(asker.shown).toHaveLength(1);
    // Once is once: the same call again is asked again.
    const again = await asker.tool("surface_connect", start("bash"));
    expect(again.status, JSON.stringify(again)).toBe("succeeded");
    await asker.tool("surface_close", { session: again.result!.sessionId });
    expect(asker.shown).toHaveLength(2);
  }, 60_000);

  it("lets the call through on this session, and the next call without asking", async () => {
    await freshBroker();
    const asker = await agent("session", () => answered("session"));
    const through = await asker.tool("surface_connect", start("bash"));
    expect(through.status, JSON.stringify(through)).toBe("succeeded");
    await asker.tool("surface_close", { session: through.result!.sessionId });
    const next = await asker.tool("surface_connect", start("bash"));
    expect(next.status, JSON.stringify(next)).toBe("succeeded");
    await asker.tool("surface_close", { session: next.result!.sessionId });
    expect(asker.shown).toHaveLength(1);
  }, 60_000);

  it("on a decline, which a client may send without showing the form, answers nothing: no do-not-retry, and the request stays for Yam (0.2.10)", async () => {
    await freshBroker();
    const asker = await agent("declined", () => ({ action: "decline" }));
    const began = Date.now();
    const refused = await asker.tool("surface_connect", start("bash"));
    expect(Date.now() - began, "returned at once, not at the hold's end").toBeLessThan(2_500);
    expect(refused.status).toBe("refused");
    const id = refused.error?.details?.accessRequest?.id;
    expect(id).toMatch(/^ar_/);
    expect(refused.error?.message).toMatch(new RegExp(`^The prompt in declined closed without an answer\\. Nothing was done, and request ${id!} still waits in Yam until \\d\\d:\\d\\d\\.$`));
    expect(refused.error?.message).not.toMatch(/said no/);
    expect(refused.error?.next).toEqual({
      kind: "tell-person",
      sentence: "My request's prompt closed without an answer, so nothing was done. You can still answer it in Yam's window, or with yam access watch in your own terminal, and then I can try again.",
    });
    expect(await statusOf(asker, id!)).toBe("pending");
  }, 60_000);

  it("refuses on deny with the person's reason, in their words", async () => {
    await freshBroker();
    const asker = await agent("denied", () => answered("deny", "not on this machine"));
    const refused = await asker.tool("surface_connect", start("bash"));
    expect(refused.status).toBe("refused");
    expect(refused.error?.message).toBe('The person said no in denied\'s prompt: "not on this machine". Nothing was done.');
    expect(refused.error?.next?.kind).toBe("do-not-retry");
  }, 60_000);

  it("returns at once on cancel, nothing done: the request stays for Yam, and the person is told how to answer it (HX-03)", async () => {
    await freshBroker();
    const asker = await agent("cancels", () => ({ action: "cancel" }));
    const began = Date.now();
    const refused = await asker.tool("surface_connect", start("bash"));
    expect(Date.now() - began, "not held after the person closed the prompt").toBeLessThan(2_500);
    expect(refused.status).toBe("refused");
    const id = refused.error?.details?.accessRequest?.id;
    expect(id).toMatch(/^ar_/);
    expect(refused.error?.message).toMatch(new RegExp(`^The prompt in cancels closed without an answer\\. Nothing was done, and request ${id!} still waits in Yam until \\d\\d:\\d\\d\\.$`));
    // Nobody at Yam: no wait that nobody can end.
    expect(refused.error?.next).toEqual({
      kind: "tell-person",
      sentence: "My request's prompt closed without an answer, so nothing was done. You can still answer it in Yam's window, or with yam access watch in your own terminal, and then I can try again.",
    });
    expect(await statusOf(asker, id!)).toBe("pending");
  }, 60_000);

  it("on cancel with Yam open, waits for the person there, and the request is still theirs to answer (HX-03)", async () => {
    await freshBroker();
    const view = await watching();
    const asker = await agent("cancels-yam-open", () => ({ action: "cancel" }));
    const began = Date.now();
    const refused = await asker.tool("surface_connect", start("bash"));
    expect(Date.now() - began).toBeLessThan(2_500);
    const id = refused.error?.details?.accessRequest?.id;
    expect(refused.error?.next).toEqual({ kind: "wait-for-person", request: id, checkWith: "access_status" });
    await view.seen("start bash");
    expect(await statusOf(asker, id!)).toBe("pending");
  }, 60_000);

  it("tells the person how to answer when nobody answered the prompt in time and Yam is not open (HX-03)", async () => {
    await freshBroker();
    // The person never answers: the form stays until the call withdraws it.
    const asker = await agent("silent", (_shown, signal) => new Promise<ElicitResult>((done) => signal.addEventListener("abort", () => done({ action: "cancel" }))));
    const began = Date.now();
    const refused = await asker.tool("surface_connect", start("bash"));
    expect(Date.now() - began, "held for the harness's budget").toBeGreaterThanOrEqual(HARNESS_WAIT_MS - 300);
    const id = refused.error?.details?.accessRequest?.id;
    // Taken back, and said so (YB-08).
    expect(refused.error?.message).toMatch(new RegExp(`^Nobody answered the prompt in silent within 6 seconds, so it was taken back\\. Nothing was done, and request ${id!} still waits in Yam until \\d\\d:\\d\\d\\.$`));
    expect(refused.error?.next?.kind).toBe("tell-person");
    expect(refused.error?.next?.sentence).toBe(
      "Nobody answered the prompt, so nothing was done. You can still answer it in Yam's window, or with yam access watch in your own terminal, and then I can try again.",
    );
    expect(await statusOf(asker, id!)).toBe("pending");
  }, 60_000);

  it("withdraws the form when the person answers in Yam first, and the call goes through on that answer", async () => {
    await freshBroker();
    const view = await watching();
    let release: (() => void) | undefined;
    const asker = await agent("answered-in-yam", (_shown, signal) =>
      new Promise<ElicitResult>((done) => {
        // The person in the harness has not answered; the form waits until it is withdrawn.
        release = () => done({ action: "cancel" });
        signal.addEventListener("abort", () => done({ action: "cancel" }));
      }),
    );
    /*
     * The SDK's client ignores a cancellation of request id 0 (1.30's
     * `_oncancel` tests the id for truth). The server pings before its first
     * form, so the form is a request the client can withdraw; nothing here
     * takes id 0 for it.
     */
    const waiting = asker.tool("surface_connect", start("bash"));
    await view.seen("start bash");
    for (const until = Date.now() + 5_000; asker.shown.length === 0 && Date.now() < until; ) await new Promise((done) => setTimeout(done, 25));
    expect(asker.shown).toHaveLength(1);
    view.press("t");
    const through = await waiting;
    expect(through.status, JSON.stringify(through)).toBe("succeeded");
    await asker.tool("surface_close", { session: through.result!.sessionId });
    for (const until = Date.now() + 2_000; !asker.shown[0]!.aborted() && Date.now() < until; ) await new Promise((done) => setTimeout(done, 25));
    expect(asker.shown[0]!.aborted(), "the form was withdrawn").toBe(true);
    release?.();
  }, 60_000);

  it("offers no tool that answers a request", async () => {
    await freshBroker();
    const asker = await agent("lister", () => ({ action: "cancel" }));
    const { tools } = await asker.client.listTools();
    expect(tools.length).toBeGreaterThan(0);
    for (const one of tools) {
      expect(one.name, one.name).not.toMatch(/answer|approve|grant|consent/i);
      expect(JSON.stringify(one.inputSchema), one.name).not.toMatch(/"(answer|approve)"/);
    }
  }, 60_000);

  it("tells a client without elicitation to tell the person, at once, as before", async () => {
    await freshBroker();
    const asker = await agent("no-form", undefined);
    const began = Date.now();
    const refused = await asker.tool("surface_connect", start("bash"));
    expect(Date.now() - began).toBeLessThan(HARNESS_WAIT_MS - 500);
    expect(refused.status).toBe("refused");
    expect(refused.error?.message).toBe('This needs a person\'s permission: start "bash".');
    expect(refused.error?.next?.kind).toBe("tell-person");
    expect(asker.shown).toHaveLength(0);
  }, 60_000);
});

/* ── an agent's own request, ahead of the task (HX-01) ────────────────────── */

describe.skipIf(!posix)("asking for access in the harness (HX-01)", () => {
  type Made = { request?: { id: string; status: string }; message?: string; next?: { kind?: string; sentence?: string; request?: string; checkWith?: string } };
  const ask = async (asker: Awaited<ReturnType<typeof agent>>, reason = "run the build"): Promise<Made> =>
    (await asker.tool("access_request", { asks: [{ permission: "program.start", scope: ["bash"] }], reason })) as unknown as Made;

  it("asks the person in its prompt, with the agent's reason, and what they allow covers the task's calls", async () => {
    await freshBroker();
    const asker = await agent("requests", () => answered("session"));
    const made = await ask(asker);
    expect(asker.shown).toHaveLength(1);
    const [form] = asker.shown;
    expect(form!.requestedSchema).toEqual(harnessForm("request", "requests"));
    expect(form!.message).toContain("• start bash");
    expect(form!.message).toContain("The agent's reason, in its own words: “run the build”");
    expect(made.request?.status, JSON.stringify(made)).toBe("approved");
    expect(made.message).toBe("The person allowed it in requests's prompt, until this agent disconnects. You may now start bash.");
    // The task's call goes through on it, without a second request.
    const through = await asker.tool("surface_connect", start("bash"));
    expect(through.status, JSON.stringify(through)).toBe("succeeded");
    await asker.tool("surface_close", { session: through.result!.sessionId });
    expect(asker.shown).toHaveLength(1);
  }, 60_000);

  it("with handover: true, shows one form listing everything it covers, and its answer covers the task's calls (D2)", async () => {
    await freshBroker();
    const asker = await agent("hands-over", () => answered("handover"));
    const made = (await asker.tool("access_request", { handover: true, reason: "fix the build" })) as unknown as Made;
    expect(asker.shown).toHaveLength(1);
    const [form] = asker.shown;
    expect(form!.requestedSchema).toEqual(harnessForm("handover", "hands-over"));
    expect(form!.message).toMatch(/^The agent "hands-over" asks you to hand this computer over to it/);
    for (const line of HANDOVER_WORDS) expect(form!.message).toContain(`  • ${line}`);
    expect(form!.message).toContain(HANDOVER_KEEPS);
    expect(made.request?.status, JSON.stringify(made)).toBe("approved");
    expect(made.message).toMatch(/^The person handed this computer over to you in hands-over's prompt, until you disconnect: /);
    // Starting a program after it is not asked again.
    const through = await asker.tool("surface_connect", start("bash"));
    expect(through.status, JSON.stringify(through)).toBe("succeeded");
    await asker.tool("surface_close", { session: through.result!.sessionId });
    expect(asker.shown).toHaveLength(1);
  }, 60_000);

  it("is the person's no, with their reason, not to be retried", async () => {
    await freshBroker();
    const asker = await agent("request-denied", () => answered("deny", "not today"));
    const made = await ask(asker);
    expect(made.request?.status).toBe("denied");
    expect(made.message).toBe('The person said no in request-denied\'s prompt: "not today". Nothing was done.');
    expect(made.next).toEqual({ kind: "do-not-retry" });
  }, 60_000);

  it("returns at once when the person closes the prompt, and the request waits in Yam (HX-03)", async () => {
    await freshBroker();
    const asker = await agent("request-cancels", () => ({ action: "cancel" }));
    const began = Date.now();
    const made = await ask(asker);
    expect(Date.now() - began).toBeLessThan(2_500);
    expect(made.request?.status).toBe("pending");
    expect(made.message).toMatch(new RegExp(`^The prompt in request-cancels closed without an answer\\. Nothing was done, and request ${made.request!.id} still waits in Yam until \\d\\d:\\d\\d\\.$`));
    expect(made.next?.kind).toBe("tell-person");
    expect(await statusOf(asker, made.request!.id)).toBe("pending");
  }, 60_000);

  it("is answered at once, as before, for a client that cannot show a form", async () => {
    await freshBroker();
    const asker = await agent("request-no-form", undefined);
    const began = Date.now();
    const made = await ask(asker);
    expect(Date.now() - began).toBeLessThan(HARNESS_WAIT_MS - 500);
    expect(made.request?.status).toBe("pending");
    expect(made.message).toBeUndefined();
    expect(made.next).toEqual({ kind: "tell-person", sentence: `I asked Yam for access (request ${made.request!.id}). Open Yam, or run yam access watch in a terminal, to answer it.` });
    expect(asker.shown).toHaveLength(0);
  }, 60_000);
});
