/**
 * `yam access …` and `yam stop` (PA-07, PA-11, computer-control design §14.1;
 * CA-F06, CA-F09).
 *
 * Every command is an access operation from the catalogue (`ACCESS_OPERATIONS`)
 * sent to the broker's route for it, as this process. The broker decides who
 * may: approving, granting and resuming need a person, which a command line is
 * only when it runs in the foreground of a terminal no agent started (design
 * §3.3). Run from anywhere else it is refused, and says why.
 *
 * `--json` prints the broker's answer and nothing else on stdout. Without it,
 * a sentence or a short list a person reads.
 *
 * `yam access watch` is the smallest person view there is (design §7.1): it
 * lists requests as they arrive and answers them with a key.
 */
import { ACCESS_OPERATIONS, type AccessOperationDescriptor } from "@svatah/yam-contract";
import { EXIT, boolOption, stringOption, type CommandIo, type ExitCode, type ParsedArgs } from "@svatah/yam-bindings-cli";
import {
  accessBroker,
  brokerStateDir,
  helloBroker,
  openAccessEvents,
  signalHelpers,
  writeStop,
  type BrokerAddress,
} from "@svatah/yam-surface-control";
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { connectToBroker } from "./surface-control.js";

/** The `access` subcommands, by the word after `yam access`. */
export const ACCESS_SUBCOMMANDS = new Map(
  ACCESS_OPERATIONS.filter((one) => one.cli?.command.startsWith("access ")).map((one) => [one.cli!.command.slice("access ".length), one]),
);

/** The answer's exit code: 0 when it was done, the access refusal's when it was not. */
function exitFor(status: number, body: unknown): ExitCode {
  if (status >= 200 && status < 300) return EXIT.ok;
  const code = (body as { error?: { code?: string } } | undefined)?.error?.code;
  if (code === "ACCESS_STOPPED") return 24 as ExitCode;
  if (status === 403 || code === "PERMISSION_REQUIRED") return EXIT.refused;
  if (status === 400) return EXIT.usage;
  return EXIT.failed;
}

/** The route for an operation, with `:id` and the like filled from the flags, and its query or body. */
function requestFor(operation: AccessOperationDescriptor, args: ParsedArgs): { path: string; body?: Record<string, unknown> } {
  const values: Record<string, unknown> = {};
  for (const flag of operation.cli?.flags ?? []) {
    const value = flag.type === "boolean" ? (boolOption(args, flag.name) ? true : undefined) : stringOption(args, flag.name);
    if (value !== undefined) values[flag.name] = value;
  }
  // The one thing a command acts on may be given bare: `yam access approve ar_7f3c`.
  const bare = args.command[2];
  const needs = (operation.cli?.flags ?? []).find((one) => one.required);
  if (bare !== undefined && needs !== undefined && values[needs.name] === undefined) values[needs.name] = bare;
  let path = operation.service.path;
  for (const [name, value] of Object.entries(values)) {
    if (path.includes(`:${name}`)) {
      path = path.replace(`:${name}`, encodeURIComponent(String(value)));
      delete values[name];
    }
  }
  if (operation.service.method === "GET" || operation.service.method === "DELETE") {
    const query = new URLSearchParams(Object.entries(values).map(([name, value]): [string, string] => [name, String(value)]));
    return { path: `${path}${query.size === 0 ? "" : `?${query.toString()}`}` };
  }
  return { path, body: values };
}

/** A sentence for a person, for the commands a person reads most. */
function sentenceFor(name: string, status: number, body: unknown): string {
  const answer = body as Record<string, unknown>;
  if (status < 200 || status >= 300) {
    const error = answer["error"] as { message?: string } | undefined;
    return error?.message ?? (typeof body === "string" ? body : JSON.stringify(body));
  }
  switch (name) {
    case "requests": {
      const requests = (answer["requests"] ?? []) as Array<{ id: string; principal: string; preview: string[]; risk: string; reason?: { text: string } }>;
      if (requests.length === 0) return "Nothing is waiting for you.";
      return requests.map((one) => describe(one)).join("\n");
    }
    case "log": {
      const entries = (answer["entries"] ?? []) as unknown[];
      if (answer["verified"] === undefined) return `${String(entries.length)} entries.`;
      if (answer["verified"] === true) return `${String(entries.length)} entries. The chain is intact: nothing was edited, removed, moved or cut off.`;
      const problems = (answer["problems"] ?? []) as Array<{ sentence: string }>;
      return [`${String(entries.length)} entries. The chain is broken:`, ...problems.map((one) => `  ${one.sentence}`)].join("\n");
    }
    case "approve":
      return `Approved ${(answer["request"] as { id: string }).id}.`;
    case "deny":
      return `Refused ${(answer["request"] as { id: string }).id}.`;
    case "status": {
      const you = answer["you"] as { kind: string; label: string };
      const requests = (answer["requests"] ?? []) as unknown[];
      return [
        `You are ${you.label} (${you.kind}).`,
        answer["stopped"] === true ? "Agents are stopped." : "Agents are not stopped.",
        answer["watched"] === true ? "A person is watching." : "Nobody is watching: an agent that needs a person is refused at once.",
        `${String(((answer["grants"] ?? []) as unknown[]).length)} grants, ${String(requests.length)} requests.`,
      ].join("\n");
    }
    default:
      return JSON.stringify(body, null, 2);
  }
}

/** One request as a person reads it: who, what, how risky, and the agent's own words, labelled as theirs. */
function describe(request: { id: string; principal: string; preview: string[]; risk: string; reason?: { text: string }; label?: string }): string {
  const words = request.reason === undefined ? "" : `\n    in its words: “${request.reason.text}”`;
  return `${request.id}  ${request.preview.join("; ")}  (risk ${request.risk})${words}`;
}

export async function accessCommand(args: ParsedArgs, io: CommandIo): Promise<ExitCode> {
  const json = boolOption(args, "json");
  const name = args.command[0] === "stop" ? "stop" : (args.command[1] ?? "");
  const operation = name === "stop" ? ACCESS_OPERATIONS.find((one) => one.name === "stop") : ACCESS_SUBCOMMANDS.get(name)?.name === undefined ? undefined : ACCESS_SUBCOMMANDS.get(name);
  if (operation === undefined) {
    io.err(`yam access takes one of: ${[...ACCESS_SUBCOMMANDS.keys()].join(", ")}.`);
    return EXIT.usage;
  }
  if (operation.name === "stop") return await stop(stringOption(args, "agent"), json, io);
  const broker = await connectToBroker(io);
  if (operation.name === "watch") return await watch(broker, io);
  const { path, body } = requestFor(operation, args);
  const answer = await accessBroker(broker, operation.service.method, path.replace(/([?&])export=[^&]*&?/, "$1").replace(/[?&]$/, ""), body);
  /*
   * `--export <file>`: the audit, written where the person asked, owner-only
   * (design §9: export is explicit). The broker answers the entries; the file
   * is this process's to write, relative to where the command was typed.
   */
  const exportTo = operation.name === "log" ? stringOption(args, "export") : undefined;
  if (exportTo !== undefined && answer.status === 200) {
    const entries = ((answer.body as { entries?: unknown[] }).entries ?? []).map((one) => JSON.stringify(one)).join("\n");
    writeFileSync(resolve(exportTo), entries === "" ? "" : `${entries}\n`, { mode: 0o600 });
  }
  if (json) io.out(JSON.stringify(answer.body, null, 2));
  else io.out(sentenceFor(operation.name, answer.status, answer.body) + (exportTo === undefined ? "" : `\nWritten to ${resolve(exportTo)}.`));
  if (operation.name === "log" && (answer.body as { verified?: boolean }).verified === false) return EXIT.failed;
  return exitFor(answer.status, answer.body);
}

/* ── yam stop ─────────────────────────────────────────────────────────────── */

/**
 * Stop every agent, or one (PA-08, design §8), without needing the broker:
 * the stop is written to disk and the driver helpers are signalled first, so
 * a broker that is busy, or stuck, cannot delay it. Then the broker is told,
 * briefly; if it does not answer, the stop holds anyway — it reads the file on
 * every call.
 */
export async function triggerStop(
  agent: string | undefined,
  by: string,
  broker?: BrokerAddress,
): Promise<{ written: string; told: boolean }> {
  const state = writeStop(brokerStateDir(), { ...(agent === undefined ? {} : { agent }), by });
  signalHelpers(brokerStateDir());
  let told = false;
  if (broker !== undefined) {
    const answer = await Promise.race([
      accessBroker(broker, "POST", "/access/stop", agent === undefined ? {} : { agent }).catch(() => undefined),
      new Promise<undefined>((done) => setTimeout(() => done(undefined), 2_000).unref()),
    ]);
    told = answer?.status === 200;
  }
  return { written: state.at ?? new Date().toISOString(), told };
}

async function stop(agent: string | undefined, json: boolean, io: CommandIo): Promise<ExitCode> {
  const { discoverBroker } = await import("@svatah/yam-surface-control");
  const found = discoverBroker();
  const done = await triggerStop(agent, "yam stop", found === undefined ? undefined : { url: found.url, token: found.token });
  if (json) io.out(JSON.stringify({ ok: true, stopped: agent ?? "every agent", at: done.written, brokerTold: done.told }, null, 2));
  else io.out(`${agent === undefined ? "Stopped every agent" : `Stopped ${agent}`}. A person resumes them with yam access resume.`);
  return EXIT.ok;
}

/* ── yam access watch ─────────────────────────────────────────────────────── */

interface Waiting {
  readonly id: string;
  readonly principal: string;
  readonly preview: string[];
  readonly risk: string;
  readonly reason?: { readonly text: string };
  readonly status: string;
}

/**
 * The smallest person view (design §7.1, §16.3): requests as they arrive,
 * answered with a key — `o` once, `t` until the agent disconnects, `n` no,
 * `N` no for good — and `q` to leave. It is a view only when its terminal
 * proves itself; otherwise it says why and stops.
 */
async function watch(broker: BrokerAddress, io: CommandIo): Promise<ExitCode> {
  const hello = (await helloBroker(broker)) as { principal: { kind: string; label: string }; notAPerson?: string };
  if (hello.principal.kind !== "person") {
    io.err(
      `This terminal cannot answer requests: ${(hello as { notAPerson?: string }).notAPerson ?? "the broker does not take it for you"}. ` +
        "Run yam access watch in a terminal of your own.",
    );
    return EXIT.refused;
  }
  const abort = new AbortController();
  const response = await openAccessEvents(broker, abort.signal);
  if (!response.ok || response.body === null) {
    io.err(`The broker would not open its event stream (${String(response.status)}).`);
    return EXIT.refused;
  }
  const waiting = new Map<string, Waiting>();
  const show = (): void => {
    const first = [...waiting.values()][0];
    if (first === undefined) {
      io.out("Nothing is waiting for you.");
      return;
    }
    io.out(`${describe(first)}${waiting.size > 1 ? `   (1 of ${String(waiting.size)} waiting)` : ""}`);
    io.out("  [o] allow once  [t] allow until it disconnects  [n] no  [N] no, for good  [^x] stop every agent  [q] leave");
  };
  io.out("Watching for requests. Agents that need you will wait while this is open.");

  const answer = async (key: string): Promise<void> => {
    const first = [...waiting.values()][0];
    if (first === undefined) return;
    const approve = key === "o" || key === "t";
    const path = `/access/requests/${encodeURIComponent(first.id)}/${approve ? "approve" : "deny"}`;
    const body = approve ? { until: key === "o" ? "once" : "disconnect" } : { always: key === "N" };
    const done = await accessBroker(broker, "POST", path, body);
    io.out(done.status === 200 ? `${approve ? "Allowed" : "Refused"} ${first.id}.` : sentenceFor("approve", done.status, done.body));
  };

  const stdin = process.stdin;
  let finish: () => void = () => undefined;
  const finished = new Promise<void>((done) => (finish = done));
  const onKey = (chunk: Buffer): void => {
    for (const key of chunk.toString("utf8")) {
      if (key === "q" || key === "\u0003") {
        finish();
        return;
      }
      // ^x stops every agent (design §7.1, §8), written to disk before anything else.
      if (key === "\u0018") {
        void triggerStop(undefined, hello.principal.label, broker).then(() => io.out("Stopped every agent. [R] resumes."));
        continue;
      }
      if (key === "R") {
        void accessBroker(broker, "POST", "/access/resume", {}).then((done) =>
          io.out(done.status === 200 ? "Agents may act again." : sentenceFor("resume", done.status, done.body)),
        );
        continue;
      }
      if ("otnN".includes(key)) void answer(key);
    }
  };
  if (stdin.isTTY) stdin.setRawMode(true);
  stdin.on("data", onKey);
  stdin.resume();

  const reader = (async () => {
    const decoder = new TextDecoder();
    let buffer = "";
    for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
      buffer += decoder.decode(chunk, { stream: true });
      let at: number;
      while ((at = buffer.indexOf("\n\n")) >= 0) {
        const block = buffer.slice(0, at);
        buffer = buffer.slice(at + 2);
        const data = block.split("\n").find((line) => line.startsWith("data: "))?.slice(6);
        if (data === undefined) continue;
        const event = JSON.parse(data) as { kind: string; request?: Waiting; requests?: Waiting[] };
        if (event.kind === "access.snapshot") for (const one of event.requests ?? []) waiting.set(one.id, one);
        if (event.kind === "access.requested" && event.request !== undefined) waiting.set(event.request.id, event.request);
        if (event.kind === "access.decided" && event.request !== undefined) waiting.delete(event.request.id);
        show();
      }
    }
  })().catch(() => undefined);

  await Promise.race([finished, reader]);
  abort.abort();
  stdin.off("data", onKey);
  if (stdin.isTTY) stdin.setRawMode(false);
  stdin.pause();
  return EXIT.ok;
}
