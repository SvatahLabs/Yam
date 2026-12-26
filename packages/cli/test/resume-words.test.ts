/**
 * "Agents may act again." only when a broker lifted the stop (W5-391).
 *
 * A resume is a request to every broker on the account, each given two
 * seconds (`briefly`): one that is busy is not waited for. The watch's R,
 * `yam access resume` and the cockpit then said "Agents may act again." with
 * the request still on its way — before any broker had lifted the stop — and
 * nothing when it landed or was refused. Here two stand-in brokers in a
 * registry of this file's own: one answers at once, one holds the resume
 * until the test lets it go.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { spawn, type ChildProcess } from "node:child_process";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { registerBroker, writeStop } from "@svatah/yam-surface-control";
import { actionById } from "@svatah/yam-screens";
import { resumeEverywhere, resumeWords } from "../src/commands/access.js";
import { useRegistry } from "../src/commands/stop.js";

const STOPPED_AGAIN = "Agents were stopped again after you chose to resume, so they stay stopped. Resume again to let them act.";

interface StandIn {
  readonly url: string;
  readonly server: Server;
  /** How it answers a resume: at once, or once the test lets it go. */
  answer: { status: number; body: unknown };
  hold: boolean;
  release?: () => void;
  /** Told when it holds a resume. */
  holding?: () => void;
  readonly sent: unknown[];
}

let root: string;
const standIns: StandIn[] = [];
/* The registry keeps one broker per process: the second stand-in is named by a process of this file's own, which it ends. */
let sleeper: ChildProcess;
const was = process.env["YAM_BROKER_STATE_DIR"];

async function standIn(name: string): Promise<StandIn> {
  const one = { answer: { status: 200, body: { ok: true } }, hold: false, sent: [] as unknown[] } as Partial<StandIn> & { sent: unknown[] };
  const server = createServer((request, response) => {
    let text = "";
    request.on("data", (chunk) => (text += String(chunk)));
    request.on("end", () => {
      const reply = (status: number, body: unknown): void => {
        response.writeHead(status, { "content-type": "application/json" });
        response.end(JSON.stringify(body));
      };
      if (request.url === "/hello") return reply(200, { connection: `c_${name}`, principal: { kind: "person", label: "You (terminal)" } });
      if (request.url === "/access/resume") {
        one.sent.push(JSON.parse(text === "" ? "{}" : text));
        if (!one.hold) return reply(one.answer!.status, one.answer!.body);
        // Once: a held resume is answered when the test lets it go, or as the file ends.
        one.release = () => {
          one.release = undefined;
          reply(one.answer!.status, one.answer!.body);
        };
        one.holding?.();
        one.holding = undefined;
        return;
      }
      reply(404, { error: "not-here" });
    });
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const url = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`;
  const stateDir = join(root, name);
  writeStop(stateDir, { by: "You (yam access watch)" });
  const pid = standIns.length === 0 ? process.pid : sleeper.pid!;
  registerBroker({ pid, url, token: "t", stateDir, startedAt: new Date().toISOString() }, join(root, "registry"));
  Object.assign(one, { url, server });
  standIns.push(one as StandIn);
  return one as StandIn;
}

/*
 * The brief a broker is given ends when its stand-in holds the resume, and never for one that answers (W5-391). A
 * brief of 200 ms let the runner decide: on a loaded macOS runner the stand-in that answers at once had the resume
 * only as the 200 ms ran out, and was counted as waiting (CI run 49210340595, `resumed: 0`, both waiting).
 */
function briefEnds(url: string): Promise<void> {
  const one = standIns.find((each) => each.url === url)!;
  return new Promise<void>((done) => {
    if (one.release !== undefined) done();
    else one.holding = done;
  });
}

beforeAll(() => {
  sleeper = spawn(process.execPath, ["-e", "setTimeout(() => undefined, 600000)"], { stdio: "ignore" });
  root = mkdtempSync(join(tmpdir(), "yam-resume-words-"));
  process.env["YAM_BROKER_STATE_DIR"] = join(root, "own");
  useRegistry(join(root, "registry"));
});
afterAll(async () => {
  useRegistry(undefined);
  sleeper.kill("SIGKILL");
  for (const one of standIns) {
    one.release?.();
    await new Promise<void>((done) => one.server.close(() => done()));
  }
  if (was === undefined) delete process.env["YAM_BROKER_STATE_DIR"];
  else process.env["YAM_BROKER_STATE_DIR"] = was;
  rmSync(root, { recursive: true, force: true });
});

describe("what a resume says when a broker has not answered (W5-391)", () => {
  it("says which brokers lifted the stop, that the resume is on its way to the other, and where to see it land", async () => {
    const quick = await standIn("quick");
    const busy = await standIn("busy");
    busy.hold = true;
    const late: Array<{ url: string; said: string | undefined }> = [];
    let heard: () => void = () => undefined;
    const landed = new Promise<void>((done) => (heard = done));
    const done = await resumeEverywhere(undefined, {
      briefEnds,
      onLate: (url, said) => {
        late.push({ url, said });
        heard();
      },
    });
    expect(done, JSON.stringify({ done, quick: quick.sent, busy: busy.sent })).toMatchObject({ resumed: 1, waiting: [busy.url] });
    expect(done.refused).toBeUndefined();
    expect(resumeWords(done, "terminal")).toBe(
      "Agents may act again on 1 of 2 brokers. Your resume is on its way to the other, which has not answered within two seconds, so agents stay stopped there until it does. Yam waits here for it.",
    );
    expect(resumeWords(done, "watch")).toMatch(/until it does\. This view says when it lands\.$/);
    expect(resumeWords(done, "cockpit")).toMatch(/until it does\. Access shows when it lands\.$/);
    expect(quick.sent).toHaveLength(1);
    // The other answers: refused, it says why; lifted, nothing more here (the copies' own word of it is the watch's next line).
    busy.answer = { status: 409, body: { status: "failed", error: { code: "STALE_REFERENCE", message: STOPPED_AGAIN } } };
    busy.release!();
    await landed;
    expect(late).toEqual([{ url: busy.url, said: STOPPED_AGAIN }]);
  });

  it("says agents stay stopped when no broker has answered, and agents may act again only when every one lifted it", async () => {
    for (const one of standIns) one.hold = true;
    const none = await resumeEverywhere(undefined, { briefEnds });
    expect(none).toMatchObject({ resumed: 0, waiting: standIns.map((one) => one.url) });
    expect(resumeWords(none, "terminal")).toBe(
      "Your resume is on its way: 2 brokers have not answered within two seconds, so agents stay stopped until they do. Yam waits here for them.",
    );
    for (const one of standIns) one.release!();
    for (const one of standIns) Object.assign(one, { hold: false, answer: { status: 200, body: { ok: true } } });
    const all = await resumeEverywhere(undefined, { briefEnds });
    expect(all).toMatchObject({ resumed: 2, waiting: [] });
    expect(resumeWords(all, "terminal")).toBe("Agents may act again, on 2 brokers.");
    expect(resumeWords({ resumed: 0, waiting: [], refused: STOPPED_AGAIN }, "watch")).toBe(STOPPED_AGAIN);
  });

  it("is what the cockpit's Let agents act again says, not a fixed sentence", async () => {
    const resume = actionById("access.resume")!;
    const said = "Your resume is on its way: Yam's broker has not answered within two seconds, so agents stay stopped until it does. Access shows when it lands.";
    expect(await resume.run({ postAccessResume: async () => ({ ok: true, resumed: 0, said }) } as never, {})).toMatchObject({ ok: true, message: said });
  });
});
