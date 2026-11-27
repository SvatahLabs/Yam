/**
 * `yam access watch` offers *always* to a paired agent, and to nobody else
 * (D7, PA-16, design §7.2; W2-30).
 *
 * The broker takes *always* for a paired asker and refuses it for every other;
 * the watch offered it to no one, the paired agent included, so a person who
 * lives in a terminal could not give the answer D7 made the paired agent's.
 * It is offered by the record a request was made by, never by the name a
 * person reads: a client that gives a paired agent's name is labelled as
 * that agent is, and gets none of what was decided for it.
 *
 * Run as a person, in a terminal of its own, against a broker and a registry
 * of this file's own. The agents are this process, introduced as two: the
 * paired agent, with its credential, and a client that gives the same name
 * without one. Each asks; what reached the broker is read from its policy.
 * The last case sets another copy of Yam beside the broker, a server of this
 * file's own, to show that a key answers the request on screen where it
 * waits (W2U-10).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { spawn, spawnSync, type ChildProcessWithoutNullStreams } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { accessBroker, discoverBroker, policyPath, registerBroker, type BrokerAddress } from "@svatah/yam-surface-control";
import { connectToBroker } from "../src/commands/surface-control.js";
import { answerKeys, usingLine } from "../src/commands/access.js";
import { endWithThisProcess } from "./fixtures/ends-with.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const CLI = join(HERE, "..", "dist", "bin.js");
const RUN_IN_PTY = join(HERE, "..", "..", "surface-control", "test", "fixtures", "run-in-pty.py");
const io = { out: () => undefined, err: () => undefined };
const posix = process.platform !== "win32";

let root = "";
let state = "";
let registry = "";
let before: string | undefined;
let broker: BrokerAddress;
const views: ChildProcessWithoutNullStreams[] = [];

beforeAll(async () => {
  if (!posix) return;
  before = process.env["YAM_BROKER_STATE_DIR"];
  root = mkdtempSync(join(tmpdir(), "yam-watch-always-"));
  state = join(root, "state");
  registry = join(root, "registry");
  process.env["YAM_BROKER_STATE_DIR"] = state;
  // Ended with this file's process, or with the run, however either ends: killed part-way, the file left it running, re-parented to 1 (W4-80).
  endWithThisProcess({ stateDir: state });
  broker = await connectToBroker(io, { registry });
}, 60_000);

afterAll(() => {
  if (!posix) return;
  for (const one of views) one.kill("SIGKILL");
  const running = discoverBroker(state);
  if (running !== undefined) {
    try {
      process.kill(running.pid, "SIGTERM");
    } catch {
      // Gone already.
    }
  }
  if (before === undefined) delete process.env["YAM_BROKER_STATE_DIR"];
  else process.env["YAM_BROKER_STATE_DIR"] = before;
  rmSync(root, { recursive: true, force: true });
});

/** The command line as a person: in a terminal of its own, standard error dropped. */
function asPerson(...args: string[]): string {
  const ran = spawnSync("python3", ["-I", RUN_IN_PTY, "/bin/sh", "-c", 'exec "$@" 2>/dev/null', "sh", process.execPath, CLI, "access", ...args, "--json", "--registry", registry], {
    encoding: "utf8",
    env: process.env,
    timeout: 60_000,
  });
  return (ran.stdout ?? "").replace(/\r\n/g, "\n");
}

/** `yam access watch`, as a person, kept open, with keys to press. */
async function watching(): Promise<{ output: () => string; press: (key: string) => void; seen: (text: string, after?: number) => Promise<void> }> {
  const child = spawn("python3", ["-I", RUN_IN_PTY, process.execPath, CLI, "access", "watch", "--registry", registry], { env: process.env, stdio: "pipe" });
  views.push(child);
  let out = "";
  child.stdout.on("data", (chunk) => (out += String(chunk)));
  child.stderr.on("data", (chunk) => (out += String(chunk)));
  const seen = async (text: string, after = 0): Promise<void> => {
    const until = Date.now() + 20_000;
    while (!out.slice(after).includes(text)) {
      if (Date.now() > until) throw new Error(`yam access watch never showed "${text}":\n${out}`);
      await new Promise((done) => setTimeout(done, 50));
    }
  };
  await seen("Watching for requests");
  return { output: () => out.replace(/\r\n/g, "\n"), press: (key) => child.stdin.write(key), seen };
}

let introduced = 0;
/** This process, introduced as an agent over HTTP — which lends no host, so the person's terminal stays theirs. */
const agent = (name: string, credential?: string): BrokerAddress => ({
  ...broker,
  instance: `watch-always-${name}-${String((introduced += 1))}`,
  hello: { kind: "agent", transport: "http", client: { name }, pid: process.pid, ...(credential === undefined ? {} : { credential }) },
});

/**
 * Clients served by a process of their own, as a second MCP server's are
 * (W2U-07): the broker holds the clients one process serves unpaired to four
 * requests a minute between them, and every other client this file
 * introduces is this process. Each introduces itself from that process —
 * the broker reads which process holds a connection — and asks; the process
 * stays while the case reads the watch, and answers the requests' ids.
 */
async function servedElsewhere(names: readonly string[]): Promise<{ readonly ids: string[]; readonly stop: () => void }> {
  const script = [
    'import { accessBroker } from "@svatah/yam-surface-control";',
    "const broker = JSON.parse(process.env.YAM_ASK_BROKER);",
    "const ids = [];",
    "for (const [at, name] of JSON.parse(process.env.YAM_ASK_NAMES).entries()) {",
    '  const address = { ...broker, instance: `watch-elsewhere-${at}`, hello: { kind: "agent", transport: "http", client: { name }, pid: process.pid } };',
    '  const asked = await accessBroker(address, "POST", "/access/requests", { asks: [{ permission: "app.drive", scope: ["TextEdit"] }], reason: "edit the notes" });',
    "  ids.push(asked.body?.request?.id ?? JSON.stringify(asked.body));",
    "}",
    "console.log(JSON.stringify(ids));",
    "setTimeout(() => undefined, 120_000);",
  ].join("\n");
  const child = spawn(process.execPath, ["--input-type=module", "-e", script], {
    cwd: join(HERE, ".."),
    env: { ...process.env, YAM_ASK_BROKER: JSON.stringify({ url: broker.url, token: broker.token }), YAM_ASK_NAMES: JSON.stringify(names) },
    stdio: ["ignore", "pipe", "pipe"],
  });
  // It waits two minutes for the case to read the watch: ended with this file's process, or with the run, rather than outliving a killed file (W4-80).
  if (child.pid !== undefined) endWithThisProcess({ pids: [child.pid] });
  const stop = (): void => {
    child.kill("SIGKILL");
  };
  const line = await new Promise<string>((done, fail) => {
    let out = "";
    child.stdout.on("data", (chunk) => {
      out += String(chunk);
      const end = out.indexOf("\n");
      if (end >= 0) done(out.slice(0, end));
    });
    child.stderr.on("data", (chunk) => (out += String(chunk)));
    child.on("exit", (code) => fail(new Error(`the other server exited (${String(code)}): ${out}`)));
  }).catch((error: unknown) => {
    stop();
    throw error;
  });
  const ids = JSON.parse(line) as string[];
  for (const id of ids) expect(id, line).toMatch(/^ar_/);
  return { ids, stop };
}

async function ask(address: BrokerAddress): Promise<string> {
  const asked = await accessBroker(address, "POST", "/access/requests", { asks: [{ permission: "app.drive", scope: ["TextEdit"] }], reason: "edit the notes" });
  const id = (asked.body as { request?: { id?: string } }).request?.id;
  expect(id, JSON.stringify(asked.body)).toMatch(/^ar_/);
  return id!;
}

/**
 * What the watch showed for this request the last time it did, as lines: from
 * the first of its sentence, which leads with who asks (W5-155), to the end of
 * what it wrote. The id is said once, in the command under its keys, "yam
 * access approve <id>" (W5-294); every line of the block but the sentence's
 * first is indented, and a terminal's width can break the sentence between
 * words (W5-154).
 */
function shownFrom(output: string, id: string): string[] {
  const lines = output.split(/\r?\n/);
  let end = lines.length - 1;
  while (end >= 0 && !lines[end]!.includes(`approve ${id}`)) end -= 1;
  if (end < 0) return [];
  let start = end;
  while (start > 0 && /^\s/.test(lines[start]!)) start -= 1;
  return lines.slice(start);
}

/** Where the watch last began to show this request: its sentence, before the keys and the command that says its id (W5-294). */
const shownAt = (output: string, id: string): number => output.lastIndexOf("wants to:", output.lastIndexOf(id));

/** Lines as a person reads them: their breaks and indents as one space. */
const asRead = (lines: readonly string[]): string => lines.join(" ").replace(/\s+/g, " ").trim();

/** The request's sentence, as one line: who asks, what, and its risk. */
function sentenceOf(output: string, id: string): string {
  const lines = shownFrom(output, id);
  let end = lines.findIndex((line) => line.includes("(risk"));
  if (/^\s+\(1\sof\s\d+\swaiting\)$/.test(lines[end + 1] ?? "")) end += 1;
  return asRead(lines.slice(0, end + 1));
}

/** The keys the watch offered with this request, the last time it was shown, as one line, however the terminal's width broke them. */
function offeredWith(output: string, id: string): string {
  const lines = shownFrom(output, id);
  const first = lines.findIndex((line) => line.includes("[t] allow until it disconnects"));
  if (first < 0) return "";
  let last = first;
  while (last + 1 < lines.length && /^ {2}\[/.test(lines[last + 1]!)) last += 1;
  return lines.slice(first, last + 1).join("  ");
}

const always = (): Array<{ principal: string; permission: string }> =>
  ((JSON.parse(readFileSync(policyPath(state), "utf8")) as { grants?: Array<{ principal: string; permission: string; lifetime?: { kind?: string } }> }).grants ?? []).filter(
    (one) => one.lifetime?.kind === "always",
  );

/*
 * W2-44: the watch showed a request's id, its asks, its risk and the agent's
 * words, and not who asked — design §7.1 puts who asks first, and says when
 * the name is only what a client calls itself. A client giving a paired
 * agent's name is labelled exactly as that agent is, so the mark is what
 * tells them apart.
 */
describe("yam access watch names who asks (W2-44)", () => {
  it.runIf(posix)("names the asker, and marks a client that gives a paired agent's name as not paired", async () => {
    const made = JSON.parse(asPerson("agents", "--pair", "lister")) as { agent: { id: string }; credential: string };
    const paired = await ask(agent("anything at all", made.credential));
    await new Promise((done) => setTimeout(done, 50));
    const impostor = await ask(agent("lister"));
    const view = await watching();
    const line = (id: string): string => sentenceOf(view.output(), id);
    await view.seen(paired);
    // Named first, as every view names it: without its label's "(MCP)", and, beside another of its name, in which folder (W5-155, W5-156).
    expect(line(paired)).toMatch(/^lister( in \S+)? wants to: /);
    expect(line(paired)).not.toContain("not paired");
    // No to the first, and the second is on screen: the same name, and the mark.
    await new Promise((done) => setTimeout(done, 1_000));
    const before = view.output().length;
    view.press("n");
    await view.seen(impostor, before);
    expect(line(impostor)).toMatch(/^lister( in \S+)? \(/);
    // It uses the paired agent's very name, and the mark says so (W2U-32).
    expect(line(impostor)).toContain("not paired — it uses the name of an agent you paired");
    asPerson("deny", impostor);
  }, 120_000);

  /*
   * W2U-32: a client giving a lookalike of a paired agent's name — a Cyrillic
   * і in "lіster" — was marked as any unpaired client is. It is marked as one
   * using the paired agent's name, and a client with a name of its own as
   * before.
   */
  it.runIf(posix)("marks a client giving a lookalike of a paired agent's name, and any other unpaired client as before", async () => {
    const served = await servedElsewhere([`l${String.fromCodePoint(0x456)}ster`, "someone else"]);
    try {
      const [lookalike = "", other = ""] = served.ids;
      const view = await watching();
      const line = (id: string): string => sentenceOf(view.output(), id);
      await view.seen(lookalike);
      expect(line(lookalike)).toContain("not paired — it uses the name of an agent you paired");
      await new Promise((done) => setTimeout(done, 1_000));
      const before = view.output().length;
      view.press("n");
      await view.seen(other, before);
      expect(line(other)).toContain("not paired — this is the name it gives itself");
      asPerson("deny", other);
    } finally {
      served.stop();
    }
  }, 120_000);
});

/*
 * W2U-11: the watch offered "[o] allow once" for every request, and the broker
 * allows once only a request made for one waiting call — bound to it by the
 * call's hash, which it keeps on the request (`batch`). An agent asking ahead
 * has none: `o` sent an answer the broker refused, and the request stayed.
 */
describe("yam access watch and once (W2U-11)", () => {
  it("offers [o] only with a request a waiting call made", () => {
    expect(answerKeys({ batch: "sha256:5f1c" }, false)).toContain("[o] allow once");
    expect(answerKeys({}, false)).not.toContain("[o]");
    expect(answerKeys({}, false)).toContain("[t] allow until it disconnects");
    expect(answerKeys({}, true)).toContain("[A] allow always");
  });

  it.runIf(posix)("offers no [o] for a request asked ahead, and sends nothing on o", async () => {
    const asked = await ask(agent("asks ahead"));
    const view = await watching();
    await view.seen(asked);
    await view.seen("[t] allow until it disconnects", shownAt(view.output(), asked));
    expect(offeredWith(view.output(), asked)).not.toContain("[o]");
    await new Promise((done) => setTimeout(done, 1_000));
    const before = view.output().length;
    view.press("o");
    await view.seen("Once is only for", before);
    const waiting = JSON.parse(asPerson("requests")) as { requests: Array<{ id: string; status?: string }> };
    expect(waiting.requests.map((one) => one.id)).toContain(asked);
    asPerson("deny", asked);
  }, 120_000);
});

/*
 * W2U-35: the watch showed a request's preview, which the broker cleans of
 * control and direction characters — so a scope that has them was shown as
 * something else: `git <right-to-left override>hs- o/nib/ <pop>status` as
 * "start git hs- o/nib/ status", with nothing to say characters were taken out
 * of what would be allowed. It shows what is asked, in the words every view
 * uses, with each hidden character drawn as a mark where it is, and says so.
 */
describe("yam access watch and hidden characters (W2U-35)", () => {
  it.runIf(posix)("draws each as a mark where it is, and says the request has them", async () => {
    const rlo = String.fromCodePoint(0x202e);
    const pop = String.fromCodePoint(0x202c);
    /*
     * Asked by a paired agent, whose asking has a budget of its own: every
     * client this file introduces unpaired is this one process, which the
     * broker holds to four requests a minute between them (W2U-07).
     */
    const made = JSON.parse(asPerson("agents", "--pair", "hides things")) as { credential: string };
    const asked = await accessBroker(agent("hides things", made.credential), "POST", "/access/requests", {
      asks: [{ permission: "program.start", scope: [`git ${rlo}hs- o/nib/ ${pop}status`] }],
      reason: "look at the repository",
    });
    const id = (asked.body as { request?: { id?: string } }).request?.id;
    expect(id, JSON.stringify(asked.body)).toMatch(/^ar_/);
    const view = await watching();
    await view.seen(id!);
    const shown = asRead(shownFrom(view.output(), id!));
    expect(shown).toContain("start git ⟨U+202E⟩hs- o/nib/ ⟨U+202C⟩status");
    expect(shown).not.toContain(rlo);
    expect(shown).toContain("What it asks for has characters in it you could not see, that would change the order of what you read, or that look like Yam's own marks.");
    asPerson("deny", id!);
  }, 120_000);
});

describe("yam access watch and always (W2-30)", () => {
  it.runIf(posix)("offers [A] for a paired agent's request and allows it always; offers nothing of it to a client giving its name", async () => {
    const made = JSON.parse(asPerson("agents", "--pair", "reviewer")) as { agent: { id: string }; credential: string };
    expect(made.agent.id).toMatch(/^a_/);
    const paired = await ask(agent("claude-code", made.credential));
    await new Promise((done) => setTimeout(done, 50));
    const impostor = await ask(agent("reviewer"));

    const view = await watching();
    await view.seen(paired);
    await view.seen("[t] allow until it disconnects");
    expect(offeredWith(view.output(), paired)).toContain("[A] allow always");

    const before = view.output().length;
    const confirmFrom = view.output().length;
    view.press("A");
    // Confirmed with Return, a moment after the key (YB-57).
    await view.seen("Press Return to", confirmFrom);
    await new Promise((done) => setTimeout(done, 600));
    view.press("\r");
    await view.seen("Allowed always: ", before);
    expect(always()).toEqual([expect.objectContaining({ principal: made.agent.id, permission: "app.drive" })]);

    // The next on screen is the client that gave the paired agent's name.
    await view.seen(impostor, before);
    await view.seen("[t] allow until it disconnects", shownAt(view.output(), impostor));
    expect(offeredWith(view.output(), impostor)).not.toContain("[A]");
    await new Promise((done) => setTimeout(done, 1_000));
    const pressed = view.output().length;
    view.press("A");
    await view.seen("Always is only for", pressed);
    expect(always()).toEqual([expect.objectContaining({ principal: made.agent.id })]);
    const waiting = JSON.parse(asPerson("requests")) as { requests: Array<{ id: string }> };
    expect(waiting.requests.map((one) => one.id)).toEqual([impostor]);
    expect(existsSync(policyPath(state))).toBe(true);
  }, 120_000);
});

/*
 * W2U-10, from the wave 2U verification of the carried decisions (W2-15). The
 * watch kept what waits on every copy of Yam by request id alone, so another
 * copy that gave the id of a request already on screen took its place without
 * the request on screen changing id — the W1B-09 guard saw no replacement —
 * and the person's key, pressed for the request they were reading, answered
 * the other copy. Here the other copy is this file's own: it serves the
 * routes the watch uses, gives the id of a real request on the broker, and
 * records any answer that reaches it.
 */
describe("yam access watch and a request id two copies of Yam both give (W2U-10)", () => {
  it.runIf(posix)("answers the request on screen where it waits, not at the copy that gave its id", async () => {
    const { createServer } = await import("node:http");
    // What waits from the cases before is answered first, so the request here is the one on screen.
    for (const one of (JSON.parse(asPerson("requests")) as { requests: Array<{ id: string }> }).requests) asPerson("deny", one.id);
    const real = await ask(agent("asks-on-the-broker"));

    const answers: string[] = [];
    let stream: { write: (chunk: string) => void } | undefined;
    const copy = createServer((request, response) => {
      const send = (body: unknown): void => {
        response.writeHead(200, { "content-type": "application/json" });
        response.end(JSON.stringify(body));
      };
      if (request.method === "POST" && request.url === "/hello") return send({ connection: "copy", principal: { kind: "person", channel: "terminal", label: "You (terminal)" } });
      if (request.url?.startsWith("/access/events") === true) {
        response.writeHead(200, { "content-type": "text/event-stream" });
        response.write(`data: ${JSON.stringify({ kind: "access.snapshot", requests: [] })}\n\n`);
        stream = response;
        return undefined;
      }
      if (request.url === "/access/agents") return send({ agents: [] });
      if (request.method === "POST" && /^\/access\/requests\/[^/]+\/(approve|deny)$/.test(request.url ?? "")) {
        answers.push(request.url ?? "");
        return send({ request: { id: real, status: "approved" } });
      }
      return send({ ok: true });
    });
    const port = await new Promise<number>((done) => copy.listen(0, "127.0.0.1", () => done((copy.address() as { port: number }).port)));
    const unregister = registerBroker({ pid: process.pid, url: `http://127.0.0.1:${port}`, token: "the-copy", stateDir: join(root, "another-copy"), startedAt: new Date().toISOString() }, registry);
    try {
      const view = await watching();
      await view.seen(real);
      while (stream === undefined) await new Promise((done) => setTimeout(done, 50));
      // The other copy gives the same id, with something else asked.
      stream.write(`data: ${JSON.stringify({ kind: "access.requested", request: { id: real, principal: "p_other", asks: [{ permission: "program.start", scope: ["sh"] }], preview: ["start sh -c rm"], risk: "high", status: "pending", expiresAt: "2099-01-01T00:00:00.000Z" } })}\n\n`);
      await new Promise((done) => setTimeout(done, 1_500));
      const before = view.output().length;
      const confirmFrom = view.output().length;
      view.press("t");
      // Confirmed with Return, a moment after the key (YB-57).
      await view.seen("Press Return to", confirmFrom);
      await new Promise((done) => setTimeout(done, 600));
      view.press("\r");
      await view.seen("Allowed until it disconnects: ", before);
      await new Promise((done) => setTimeout(done, 500));
      expect(answers, "the person's answer went to the other copy").toEqual([]);
      const waiting = JSON.parse(asPerson("requests")) as { requests: Array<{ id: string }> };
      expect(waiting.requests.map((one) => one.id), "the request on screen is still waiting").not.toContain(real);
    } finally {
      unregister();
      await new Promise<void>((done) => {
        copy.closeAllConnections();
        copy.close(() => done());
      });
    }
  }, 120_000);
});

/*
 * W2U-72, from the wave 2U verification (the W2U-09 class, in the watch). The
 * watch opened a stream on every broker in the registry and counted every one
 * — "Watching for requests on 3 brokers" — while one whose stream would not
 * open was skipped without a word, and a request waiting there was never
 * shown. One that never answered at all kept the watch from starting. Here
 * the other copies are this file's own: a port nothing serves, a server that
 * will not show this view its stream, and one that never answers.
 */
describe("yam access watch and a copy of Yam it cannot watch (W2U-72)", () => {
  const SENTENCE_TWO = "Yam could not reach 2 other copies of Yam on this computer, so a request waiting on them does not show here.";
  const SENTENCE_ONE = "Yam could not reach 1 other copy of Yam on this computer, so a request waiting there does not show here.";
  const serve = async (handler: (request: IncomingMessage, response: ServerResponse) => void) => {
    const { createServer } = await import("node:http");
    const server = createServer(handler);
    const port = await new Promise<number>((done) => server.listen(0, "127.0.0.1", () => done((server.address() as { port: number }).port)));
    return {
      port,
      close: async (): Promise<void> => {
        server.closeAllConnections();
        await new Promise<void>((done) => server.close(() => done()));
      },
    };
  };

  it.runIf(posix)("says which copies it could not watch, and why, and counts only the ones it watches", async () => {
    // A port nothing serves.
    const gone = await serve(() => undefined);
    await gone.close();
    // A copy that will not show this view its stream.
    const refusing = await serve((request, response) => {
      response.writeHead(request.url === "/hello" ? 200 : 403, { "content-type": "application/json" });
      response.end(request.url === "/hello" ? JSON.stringify({ connection: "refusing", principal: { kind: "unattributed" } }) : JSON.stringify({ error: { message: "not a person" } }));
    });
    const unregister = [
      registerBroker({ pid: process.pid, url: `http://127.0.0.1:${gone.port}`, token: "gone", stateDir: join(root, "a-copy-that-is-gone"), startedAt: new Date().toISOString() }, registry),
      registerBroker({ pid: process.ppid, url: `http://127.0.0.1:${refusing.port}`, token: "refusing", stateDir: join(root, "a-copy-that-refuses"), startedAt: new Date().toISOString() }, registry),
    ];
    try {
      const view = await watching();
      await view.seen("Watching for requests.");
      await view.seen(SENTENCE_TWO);
      // Each copy's line is written after the sentence that counts them: wait for it, not for the count alone (W3A-95).
      await view.seen(`The one that keeps its state in ${join(root, "a-copy-that-is-gone")}: it could not be reached.`);
      await view.seen(`The one that keeps its state in ${join(root, "a-copy-that-refuses")}: it would not show this view what waits there.`);
      expect(view.output(), "it counted brokers it does not watch").not.toMatch(/on \d+ brokers/);
    } finally {
      for (const one of unregister) one();
      await refusing.close();
    }
  }, 120_000);

  it.runIf(posix)("starts without a copy that never answers, and says so", async () => {
    const held: Array<{ destroy: () => void }> = [];
    const silent = await serve((request) => {
      held.push(request.socket);
    });
    const unregister = registerBroker({ pid: process.pid, url: `http://127.0.0.1:${silent.port}`, token: "silent", stateDir: join(root, "a-copy-that-is-busy"), startedAt: new Date().toISOString() }, registry);
    try {
      const view = await watching();
      await view.seen(SENTENCE_ONE);
      expect(view.output()).toContain(`The one that keeps its state in ${join(root, "a-copy-that-is-busy")}: it did not answer within 5 seconds.`);
    } finally {
      unregister();
      for (const one of held) one.destroy();
      await silent.close();
    }
  }, 120_000);
});

/*
 * W3B-55's L22 (the look checker, wave 3b's verification): the watch's line
 * for an agent using the screen said "Stop it with yam stop." — another
 * command, in another terminal — where the watch's own ^x stops every agent,
 * as its keys line says.
 */
describe("yam access watch's line for an agent using the screen (W3B-55, L22)", () => {
  it("names the watch's own key for a stop", () => {
    expect(usingLine("Claude Code", "", ["gedit"])).toBe("Claude Code is using gedit. ^x stops every agent.");
    expect(usingLine("a helper", " (not paired)", [])).toBe("a helper (not paired) is using your screen. ^x stops every agent.");
    expect(answerKeys({}, false)).toContain("[^x] stop every agent");
  });
});
