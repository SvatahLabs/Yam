/**
 * The decision point applied to the broker's operations (PA-01, PA-14,
 * computer-control design §4, §10.2, CA-F04).
 *
 * Each case is an escalation or a tightening an agent could have used before
 * this task, sent as a raw broker call with the agent's identity and checked
 * by what reached the adapter: the fake adapter below records every session it
 * was asked to open and every action it was asked to perform.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { spawn, type ChildProcess } from "node:child_process";
import { copyFileSync, existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AgentSurface } from "@svatah/yam-surface";
import {
  AuditLog,
  CONNECTION_HEADER,
  Principals,
  admit,
  callBroker,
  createAdapterFactory,
  createSessionStore,
  generateToken,
  goodbyeBroker,
  helloBroker,
  pairAgent,
  policyPath,
  startBroker,
  readStop,
  stopPath,
  writeStop,
  writePolicy,
  type ProcessFacts,
  type ProcessTable,
  type RunningBroker,
} from "../src/index.js";
import { confirmAgent } from "./fixtures/confirm.js";

/*
 * These cases judge real processes through the broker's own process table, so
 * they run where that table has run: Linux and macOS. Windows' table has only
 * met output written down in its commands' documented formats (W1A-04), never
 * a Windows machine, so they stay off there until one runs them (CA-D03).
 */
const posix = process.platform === "linux" || process.platform === "darwin";
/**
 * The desktop adapter this host's broker accepts. The fake surface stands in
 * for it, but the broker still refuses an adapter another platform owns, which
 * is why these cases, written with `atspi`, could only ever run on Linux.
 */
const DESKTOP = process.platform === "darwin" ? "ax" : process.platform === "win32" ? "uia" : "atspi";
const opened: Array<Record<string, unknown>> = [];
const acted: string[] = [];

/** A process whose executable is called `yam`, as the packaged app's is, standing in for Yam. */
let fakeYam: ChildProcess | undefined;

function fakeSurface(): AgentSurface {
  let name: unknown;
  return {
    kind: "web",
    capabilities: () => ({ upload: true }),
    open: async (init: Record<string, unknown>) => {
      opened.push(init);
      name = init["processName"];
    },
    // What the application called "Electron" turns out to be, once looked up.
    targetProcesses: async () => (name === "Electron" && fakeYam?.pid !== undefined ? [fakeYam.pid] : []),
    close: async () => undefined,
    snapshot: async () => ({ tree: "", hash: "h", nodes: 0 }),
    act: async (action: string) => {
      acted.push(action);
      return { ok: true };
    },
    read: async () => "https://example.com/",
    check: async () => ({ ok: true }),
    describe: async () => ({ role: "button", name: "Go" }),
    screenshot: async () => undefined,
  } as unknown as AgentSurface;
}

let broker: RunningBroker;
let token: string;
let state: string;

beforeAll(async () => {
  state = mkdtempSync(join(tmpdir(), "yam-access-point-"));
  token = generateToken();
  broker = await startBroker({
    token,
    stateDir: state,
    registeredAdapters: ["playwright", "process", DESKTOP],
    factory: createAdapterFactory(async () => fakeSurface(), () => ["playwright", "process", DESKTOP]),
  });
});
afterAll(async () => {
  fakeYam?.kill();
  await broker.close();
  rmSync(state, { recursive: true, force: true });
});


/** An agent whose configuration a person has confirmed (D10), so what its flags allow is allowed: this file tests something else. */
const ready = async <A extends Parameters<typeof confirmAgent>[0]>(address: A): Promise<A> => {
  await confirmAgent(address, state);
  return address;
};

let n = 0;
const agent = (launch: Record<string, unknown> = {}, project?: string) => ({
  url: broker.url,
  token,
  instance: `agent-${(n += 1)}`,
  hello: { kind: "agent" as const, transport: "stdio" as const, client: { name: "probe" }, launch, ...(project === undefined ? {} : { project }) },
});
/*
 * Every agent here is one process, this one, and the broker holds the server
 * of an agent that is not paired to three waiting requests and four new ones a
 * minute, whatever names it gives (W2U-07). A case that reads what a request
 * says asks as a paired agent of its own, whose budget follows its record, so
 * that no case meets the requests another left.
 */
const pairedAgent = (launch: Record<string, unknown> = {}) => {
  const address = agent(launch);
  const { credential } = pairAgent(state, { name: `asker ${String(n)}`, by: "You (terminal)" });
  return { ...address, hello: { ...address.hello, credential } };
};
const nobody = { url: () => broker.url };

type Answer = { status: string; error?: { code: string; message: string; details?: { kind?: string; forPerson?: string }; next?: { kind: string } }; result?: { sessionId?: string } };

describe.skipIf(!posix)("Yam is excluded from every agent permission (design §10.2)", () => {
  it("refuses an agent driving Yam even with --allow-app '*', and reaches no adapter", async () => {
    const before = opened.length;
    const address = await ready(agent({ allowApps: ["*"] }));
    const answer = (await callBroker(address, "connect", { app: "Yam", adapter: DESKTOP })) as Answer;
    expect(answer.status).toBe("refused");
    expect(answer.error?.details?.kind).toBe("excluded");
    expect(answer.error?.message).toContain("may not drive Yam itself");
    expect(opened.length).toBe(before);
    await goodbyeBroker(address);
  });

  /*
   * W3B-70: the test build calls itself "Yam Test" (`forge.config.ts`, bundle
   * `com.svatah.yam.test`), and that was none of Yam's names, so a connect
   * naming it with no adapter was not refused as driving Yam: it opened an
   * empty Playwright session. It is refused by name, as "Yam" is, and no
   * session is opened.
   */
  it("refuses an agent driving Yam's test build by name, with no adapter named, and opens no session", async () => {
    const address = await ready(agent({ allowApps: ["*"] }));
    for (const app of ["Yam Test", "yam-test", "Yam_Test", "Yam Test.app", "com.svatah.yam.test"]) {
      const before = opened.length;
      const sessions = broker.sessions.list().length;
      const answer = (await callBroker(address, "connect", { app })) as Answer;
      expect(answer.status, app).toBe("refused");
      expect(answer.error?.details?.kind, app).toBe("excluded");
      expect(answer.error?.message, app).toContain("may not drive Yam itself");
      expect(opened.length, app).toBe(before);
      expect(broker.sessions.list().length, app).toBe(sessions);
    }
    await goodbyeBroker(address);
  });

  /*
   * A name is what an application calls itself. Yam's window can answer to
   * "Electron" on a desktop that runs it from a checkout, and the AT-SPI, AX
   * and UIA adapters address an application by name — so the broker asks the
   * adapter which process the name meant, and judges that (design §10.2).
   * Shown failing without the guard: with `excludedSession`'s call removed
   * from the broker, the connect succeeds and the session is handed back.
   */
  it("refuses an agent driving Yam by another name, judged by the process, and closes the session unused", async () => {
    const dir = mkdtempSync(join(tmpdir(), "yam-fake-app-"));
    // A copy of Node, not of `/bin/sleep`: macOS kills a copied system binary on Apple silicon.
    copyFileSync(process.execPath, join(dir, "yam"));
    fakeYam = spawn(join(dir, "yam"), ["-e", "setTimeout(() => {}, 600_000)"], { stdio: "ignore" });
    await new Promise((done) => setTimeout(done, 300));
    try {
      const address = await ready(agent({ allowApps: ["*"] }));
      const answer = (await callBroker(address, "connect", { app: "Electron", adapter: DESKTOP })) as Answer;
      expect(answer.status).toBe("refused");
      expect(answer.error?.details?.kind).toBe("excluded");
      expect(answer.error?.message).toContain("may not drive Yam itself");
      expect(broker.sessions.list().filter((one) => one.adapter === DESKTOP)).toEqual([]);

      // A person who named Yam was asked about Yam: that is what lets it through.
      const named = await ready(agent({ allowApps: ["Yam", "Electron"] }));
      const allowed = (await callBroker(named, "connect", { app: "Electron", adapter: DESKTOP })) as Answer;
      expect(allowed.status).toBe("succeeded");
      await callBroker(named, "close", { session: allowed.result!.sessionId! });
      await goodbyeBroker(address);
      await goodbyeBroker(named);
    } finally {
      fakeYam.kill();
      fakeYam = undefined;
      rmSync(dir, { recursive: true, force: true });
    }
  });

  /*
   * The renderer's debugging port is a way in that needs no accessibility at
   * all, and loopback attaches are allowed to agents by default. So the
   * endpoint's owner is looked up and judged (design §10.2). Shown failing
   * without the guard: with `exclusionOf`'s `web.attach` branch removed, the
   * connect reaches the adapter.
   */
  it("refuses an agent attaching to a debugging port Yam's process serves, and allows one another process serves", async () => {
    const dir = mkdtempSync(join(tmpdir(), "yam-fake-port-"));
    const node = join(dir, "yam");
    copyFileSync(process.execPath, node);
    const listen = "require('node:http').createServer().listen(0, '127.0.0.1', function () { console.log(this.address().port) })";
    const serve = (executable: string): Promise<{ child: ChildProcess; port: number }> =>
      new Promise((done) => {
        const child = spawn(executable, ["-e", listen], { stdio: ["ignore", "pipe", "ignore"] });
        child.stdout!.once("data", (chunk: Buffer) => done({ child, port: Number(chunk.toString().trim()) }));
      });
    const yam = await serve(node);
    const other = await serve(process.execPath);
    try {
      const before = opened.length;
      const address = await ready(agent());
      const refused = (await callBroker(address, "connect", { attach: `http://127.0.0.1:${String(yam.port)}` })) as Answer;
      expect(refused.status).toBe("refused");
      expect(refused.error?.details?.kind).toBe("excluded");
      expect(opened.length).toBe(before);

      const allowed = (await callBroker(address, "connect", { attach: `http://127.0.0.1:${String(other.port)}` })) as Answer;
      expect(allowed.status).toBe("succeeded");
      await callBroker(address, "close", { session: allowed.result!.sessionId! });
      await goodbyeBroker(address);
    } finally {
      yam.child.kill();
      other.child.kill();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("lets an agent drive Yam when the person named it, as the self-test suite does", async () => {
    const address = await ready(agent({ allowApps: ["Yam"] }));
    const answer = (await callBroker(address, "connect", { app: "Yam", adapter: DESKTOP })) as Answer;
    expect(answer.status).toBe("succeeded");
    await callBroker(address, "close", { session: answer.result!.sessionId! });
    await goodbyeBroker(address);
  });
});

describe.skipIf(!posix)("script in a page needs a person's permission (D2)", () => {
  it("refuses an agent's evaluate before it reaches the page, and lets an unattributed client through (D4)", async () => {
    const address = await ready(agent());
    const session = ((await callBroker(address, "connect", { url: "https://example.com/" })) as Answer).result!.sessionId!;
    acted.length = 0;
    const refused = (await callBroker(address, "act", { session, action: "evaluate", args: { script: "1" } })) as Answer;
    expect(refused.status).toBe("refused");
    expect(refused.error?.next?.kind).toBe("tell-person");
    expect(acted).toEqual([]);

    const plain = { url: nobody.url(), token, hello: { kind: "unattributed" as const, transport: "cli" as const } };
    const allowed = (await callBroker(plain, "act", { session, action: "evaluate", args: { script: "1" } })) as Answer;
    expect(allowed.error?.code).not.toBe("PERMISSION_REQUIRED");
    expect(acted).toContain("evaluate");
    await callBroker(plain, "close", { session });
    await goodbyeBroker(address);
  });
});

describe.skipIf(!posix)("a program an agent starts gets no variable that makes it another program (design §4)", () => {
  it("refuses PATH, a loader variable and YAM_* in the environment it supplies, and starts nothing", async () => {
    const before = opened.length;
    const address = await ready(agent({ allowPrograms: ["bash"] }));
    for (const env of [{ PATH: "/tmp/evil" }, { LD_PRELOAD: "/tmp/x.so" }, { YAM_PRINCIPAL: "p_person" }, { NODE_OPTIONS: "--require /tmp/x" }]) {
      const answer = (await callBroker(address, "connect", { app: "bash", adapter: "process", launch: { env } })) as Answer;
      expect(answer.status, JSON.stringify(env)).toBe("refused");
      expect(answer.error?.message).toContain(Object.keys(env)[0]);
    }
    expect(opened.length).toBe(before);
    // A harmless variable is fine, and the program gets a shell's environment, not the broker's.
    const allowed = (await callBroker(address, "connect", { app: "bash", adapter: "process", launch: { env: { LANG: "C" } } })) as Answer;
    expect(allowed.status).toBe("succeeded");
    const launch = (opened.at(-1) as { launch: { env: Record<string, string>; inheritEnv: boolean } }).launch;
    expect(launch.inheritEnv).toBe(false);
    expect(launch.env["LANG"]).toBe("C");
    expect(launch.env["YAM_PRINCIPAL"]).toMatch(/^p_/);
    await callBroker(address, "close", { session: allowed.result!.sessionId! });
    await goodbyeBroker(address);
  });
});

describe.skipIf(!posix)("operations outside the broker ask it (design §4, POST /decide)", () => {
  const ask = async (address: ReturnType<typeof agent>, permission: string, target: string) => {
    const { connection } = await helloBroker(address);
    const response = await fetch(`${broker.url}/decide`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json", [CONNECTION_HEADER]: connection },
      body: JSON.stringify({ permission, target }),
    });
    return (await response.json()) as { effect: string };
  };

  it("lets an agent whose server was started on a project run it, and nothing else", async () => {
    const onProject = await ready(agent({}, "/home/me/proj"));
    expect((await ask(onProject, "project.run", "/home/me/proj")).effect).toBe("allow");
    expect((await ask(onProject, "project.run", "/home/me/other")).effect).toBe("deny");
    const elsewhere = await ready(agent());
    expect((await ask(elsewhere, "project.run", "/home/me/proj")).effect).toBe("deny");
    await goodbyeBroker(onProject);
    await goodbyeBroker(elsewhere);
  });
});

describe.skipIf(!posix)("what a person approves is what they read (PA-07, design §7.1)", () => {
  // The paired askers' records go, so that a later case finds no policy it did not write.
  afterAll(() => rmSync(policyPath(state), { force: true }));
  const ask = async (scope: string[]): Promise<{ status: number; body: { request?: { preview: string[] }; error?: { message: string } } }> => {
    const address = pairedAgent();
    const { connection } = await helloBroker(address);
    const response = await fetch(`${broker.url}/access/requests`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json", [CONNECTION_HEADER]: connection },
      body: JSON.stringify({ asks: [{ permission: "program.start", scope }], reason: "set up the build tools" }),
    });
    const body = (await response.json()) as { request?: { preview: string[] }; error?: { message: string } };
    await goodbyeBroker(address);
    return { status: response.status, body };
  };

  /*
   * W1B-04, as found: twenty-eight names and a `*` read "start git, npm, …,
   * dart,…" in `yam access requests`, and approving it let the agent start
   * any program.
   */
  it("shows a wildcard in words and in full, however long the list before it", async () => {
    const names = ["git", "npm", "node", "python3", "pip3", "make", "cargo", "go", "rustc", "javac", "gradle", "mvn", "docker", "kubectl",
      "terraform", "ansible", "ruby", "gem", "bundle", "perl", "php", "composer", "swift", "xcodebuild", "dotnet", "flutter", "dart"];
    const asked = await ask([...names, "*"]);
    expect(asked.status).toBe(200);
    expect(asked.body.request?.preview).toEqual([`start ${names.join(", ")}, and any other program`]);
  });

  it("makes no request a person could not read whole", async () => {
    const asked = await ask(Array.from({ length: 120 }, (_, at) => `tool${String(at)}`));
    expect(asked.status).toBe(400);
    expect(asked.body.error?.message).toContain("A person reads all of a request");
  });
});

/*
 * W1B-19: what a grant covers is what the person read, completing W1B-04.
 * The independent re-check of W1B-04 (2026-10-10) found the preview whole
 * but the scope still wider than it: an empty entry read as nothing and
 * covered every address or every file; a padded " *" read as a name and was
 * a wildcard; dot segments read as one place and reached another; an upload
 * was checked by its first file while every file it named was uploaded; and
 * a waiting call read "start bash -c ls" when allowing it until the agent
 * disconnects allowed bash with any arguments.
 */
describe.skipIf(!posix)("what a grant covers is what the person read (PA-07, W1B-19)", () => {
  // Each a paired agent of its own, so no case meets another's three waiting requests; and their records go after.
  afterAll(() => rmSync(policyPath(state), { force: true }));
  const ask = async (permission: string, scope: string[]): Promise<{ status: number; body: { request?: { preview: string[]; asks: Array<{ scope: string[] }> } } }> => {
    const address = pairedAgent();
    const { connection } = await helloBroker(address);
    const response = await fetch(`${broker.url}/access/requests`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json", [CONNECTION_HEADER]: connection },
      body: JSON.stringify({ asks: [{ permission, scope }], reason: "a task" }),
    });
    const body = (await response.json()) as { request?: { preview: string[]; asks: Array<{ scope: string[] }> } };
    await goodbyeBroker(address);
    return { status: response.status, body };
  };

  it("makes no request with an entry that reads as nothing", async () => {
    expect((await ask("web.open", ["https://docs.example.com/", ""])).status).toBe(400);
    expect((await ask("file.upload", ["/Users/me/proj", "  "])).status).toBe(400);
  });

  it("asks for what it shows: a padded wildcard in words, and paths and addresses with their dot segments resolved", async () => {
    const padded = await ask("program.start", ["git", " *"]);
    expect(padded.body.request?.preview).toEqual(["start git, and any other program"]);
    expect(padded.body.request?.asks[0]?.scope).toEqual(["git", "*"]);
    const dotted = await ask("program.start", ["/usr/bin/git/../../../bin/sh"]);
    expect(dotted.body.request?.preview).toEqual(["start /bin/sh"]);
    const address = await ask("web.open", ["file:///Users/me/proj/report.html/../../../../etc/hosts"]);
    expect(address.body.request?.preview).toEqual(["open file:///etc/hosts"]);
  });

  it("checks every file an upload names, under every name it is given, with its dot segments resolved", async () => {
    const allowed = mkdtempSync(join(tmpdir(), "yam-upload-"));
    const inside = join(allowed, "a.txt");
    writePolicy(state, [
      {
        id: "g_upload",
        principal: "agent:*",
        permission: "file.upload",
        scope: [allowed],
        effect: "allow",
        lifetime: { kind: "always" },
        attendance: "attended",
        origin: "policy",
        createdBy: "You (terminal)",
        createdAt: "2026-10-10T00:00:00Z",
      },
    ]);
    const address = await ready(agent());
    try {
      const session = ((await callBroker(address, "connect", { url: "https://example.com/" })) as Answer).result!.sessionId!;
      const before = acted.length;
      for (const args of [{ files: [inside, "/etc/hosts"] }, { paths: inside, files: ["/etc/hosts"] }, { files: [join(allowed, "..", "elsewhere.txt")] }]) {
        const answer = (await callBroker(address, "act", { session, action: "upload", args })) as Answer;
        expect(answer.error?.code, JSON.stringify(args)).toBe("PERMISSION_REQUIRED");
      }
      expect(acted.length, "an upload outside the grant reached the adapter").toBe(before);
      const insideAnswer = (await callBroker(address, "act", { session, action: "upload", args: { files: [inside] } })) as Answer;
      expect(insideAnswer.status, JSON.stringify(insideAnswer.error)).toBe("succeeded");
      await callBroker(address, "close", { session });
    } finally {
      rmSync(policyPath(state), { force: true });
      await goodbyeBroker(address);
      rmSync(allowed, { recursive: true, force: true });
    }
  });

  it("says what allowing a waiting call until the agent disconnects allows, beside the call it waits on", async () => {
    const address = pairedAgent();
    const answer = (await callBroker(address, "connect", { app: "bash", adapter: "process", launch: { args: ["-c", "ls"] } })) as Answer;
    expect(answer.status).toBe("refused");
    const { connection } = await helloBroker(address);
    const status = (await (
      await fetch(`${broker.url}/access`, { headers: { authorization: `Bearer ${token}`, [CONNECTION_HEADER]: connection } })
    ).json()) as { requests: Array<{ preview: string[] }> };
    expect(status.requests.at(-1)?.preview).toEqual(["start bash, with any arguments (it asked to run: bash -c ls)"]);
    await goodbyeBroker(address);
  });
});

describe.skipIf(!posix)("what only a person may do is refused to anyone else, and anyone may stop (design §3.5, §8, §14.1)", () => {
  /*
   * Who may call each access operation was settled in wave 1a, before the
   * operations existed; wave 1b built them. Shown failing without the guard:
   * with the `caller === "person"` check removed from the broker, the rows
   * reach their handlers instead of answering 403.
   *
   * The second case's last step stops every agent on this file's broker, so
   * it runs after every case that needs an agent to act.
   */

  /*
   * An agent approving its own request, granting itself a permission or
   * reading the log is what a person most needs to find in the audit
   * (PA-13: every access decision). A refusal at the person-only door was
   * answered before anything was written (W1B-02), so it left no trace.
   */
  it("records every refused person-only attempt in the audit, as whoever made it", async () => {
    const attempt = async (address: { url: string; token: string; hello: Record<string, unknown> }, method: string, path: string) => {
      const { connection } = await helloBroker(address as Parameters<typeof helloBroker>[0]);
      const response = await fetch(`${broker.url}${path}`, {
        method,
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json", [CONNECTION_HEADER]: connection },
        ...(method === "GET" ? {} : { body: "{}" }),
      });
      expect(response.status, `${method} ${path}`).toBe(403);
    };
    const an = await ready(agent());
    const plain = { url: broker.url, token, hello: { kind: "unattributed" as const, transport: "cli" as const } };
    await attempt(an, "POST", "/access/requests/ar_selfapproved/approve");
    await attempt(an, "GET", "/access/log");
    await attempt(plain, "POST", "/access/grants");
    // Refused inside its handler: an agent may withdraw only a request of its own.
    await attempt(an, "POST", "/access/requests/ar_selfapproved/deny");

    const refused = new AuditLog({ stateDir: state })
      .read()
      .entries.filter((entry) => entry.kind === "operation" && entry.outcome === "refused PERMISSION_REQUIRED")
      .map((entry) => ({
        who: (entry.principal as { kind?: string } | undefined)?.kind,
        operation: (entry.operation as { name?: string; request?: string } | undefined)?.name,
        request: (entry.operation as { request?: string } | undefined)?.request,
      }));
    expect(refused).toEqual(
      expect.arrayContaining([
        { who: "agent", operation: "access.approve", request: "ar_selfapproved" },
        { who: "agent", operation: "access.log", request: undefined },
        { who: "unattributed", operation: "access.grant", request: undefined },
        { who: "agent", operation: "access.deny", request: "ar_selfapproved" },
      ]),
    );
    await goodbyeBroker(an);
  });

  it("refuses an agent and an unattributed process every person-only route, and writes no policy", async () => {
    const send = async (address: { url: string; token: string; hello: Record<string, unknown> }, method: string, path: string) => {
      const { connection } = await helloBroker(address as Parameters<typeof helloBroker>[0]);
      const response = await fetch(`${broker.url}${path}`, {
        method,
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json", [CONNECTION_HEADER]: connection },
        ...(method === "GET" || method === "DELETE" ? {} : { body: "{}" }),
      });
      return { status: response.status, body: (await response.json()) as Answer };
    };
    const routes: Array<[string, string]> = [
      ["POST", "/access/grants"],
      ["POST", "/access/requests/ar_1/approve"],
      ["POST", "/access/resume"],
      ["POST", "/access/confirmations"],
      ["POST", "/access/shares"],
      ["GET", "/access/requests"],
      ["GET", "/access/log"],
      ["POST", "/access/broker/adopt"],
    ];
    const an = await ready(agent());
    const plain = { url: broker.url, token, hello: { kind: "unattributed" as const, transport: "cli" as const } };
    for (const who of [an, plain]) {
      for (const [method, path] of routes) {
        const answer = await send(who, method, path);
        expect(answer.status, `${who.hello.kind} ${method} ${path}`).toBe(403);
        expect(answer.body.error?.code).toBe("PERMISSION_REQUIRED");
        expect(answer.body.error?.message).toContain("Only a person can do this");
        // The person's own words beside the agent's (W5-1134): what Yam's tray or window shows when its own call is refused so.
        expect(answer.body.error?.details?.forPerson, `${who.hello.kind} ${method} ${path}`).toMatch(/^Yam could not tell that this came from you/);
        expect(answer.body.error?.details?.forPerson).not.toMatch(/an agent is told|Only a person/);
      }
      // A stop only lowers access: anyone may ask for one, and it is not refused as theirs (PA-08).
      const stopped = await send(who, "POST", "/access/stop");
      expect(stopped.status, `${who.hello.kind} POST /access/stop`).toBe(200);
      expect(existsSync(stopPath(state))).toBe(true);
    }
    expect(existsSync(policyPath(state))).toBe(false);
    await goodbyeBroker(an);
  });
});

describe("a server started inside an agent's tree hands out no more than that agent holds (design §3.5)", () => {
  /*
   * W1B-28 (owner, 2026-10-10: a nested server shares its parent agent's
   * configuration). A `yam mcp` started inside an agent's tree had a
   * configuration of its own, so a person's stop of that agent — which names
   * its configuration (W1B-05) — did not reach it, and it had quotas,
   * approvals and deny-always of its own as well.
   */
  it("is its parent's agent: one configuration, so a stop of the parent reaches it (W1B-28)", async () => {
    const proc = (pid: number, parent: number, extra: Partial<ProcessFacts> = {}): ProcessFacts => ({
      pid, parent, start: `t${pid}`, executable: "/usr/bin/node", command: ["node"], session: 10, group: pid, terminal: 0,
      foreground: -1, stdinTerminal: false, stdoutTerminal: false, ...extra,
    });
    const tree = [proc(1, 0), proc(90, 1, { executable: "/usr/bin/claude" }), proc(100, 90), proc(400, 90), proc(410, 400)];
    const table: ProcessTable = { verifies: true, read: async (pid) => tree.find((one) => one.pid === pid), ownsConnection: async () => true };
    const principals = new Principals({ table, brokerPid: 7 });
    const socket = { clientPort: 1, serverPort: 2 };
    const parent = await principals.hello({ kind: "agent", transport: "stdio", client: { name: "parent" }, pid: 100, launch: { allowPrograms: ["bash"] } }, socket);
    const nested = await principals.hello({ kind: "agent", transport: "stdio", client: { name: "nested" }, pid: 410, launch: { allowPrograms: ["bash"] } }, socket);
    if ("refused" in parent || "refused" in nested) throw new Error("refused");
    expect(nested.connection.principal.configuration).toBe(parent.connection.principal.configuration);

    // A person stops the parent, by its id and its configuration, as `yam stop --agent` does.
    const stateDir = mkdtempSync(join(tmpdir(), "yam-nested-"));
    writeStop(stateDir, { agent: parent.connection.principal.id, configuration: parent.connection.principal.configuration!, by: "a person" });
    const ctx = { principals, stateDir, sessions: createSessionStore(), table, personViewLive: () => false, stop: () => readStop(stateDir) };
    const answer = await admit(ctx, nested.connection, "connect", { app: "bash", adapter: "process" });
    expect("refused" in answer && JSON.stringify(answer.refused)).toContain("ACCESS_STOPPED");
    rmSync(ctx.stateDir, { recursive: true, force: true });
  });

  it("caps a nested server's flags at its parent's", async () => {
    const proc = (pid: number, parent: number, extra: Partial<ProcessFacts> = {}): ProcessFacts => ({
      pid, parent, start: `t${pid}`, executable: "/usr/bin/node", command: ["node"], session: 10, group: pid, terminal: 0,
      foreground: -1, stdinTerminal: false, stdoutTerminal: false, ...extra,
    });
    const tree = [proc(1, 0), proc(90, 1, { executable: "/usr/bin/claude" }), proc(100, 90), proc(400, 90), proc(410, 400)];
    const table: ProcessTable = {
      verifies: true,
      read: async (pid) => tree.find((one) => one.pid === pid),
      ownsConnection: async () => true,
    };
    const principals = new Principals({ table, brokerPid: 7 });
    const socket = { clientPort: 1, serverPort: 2 };
    const parent = await principals.hello({ kind: "agent", transport: "stdio", pid: 100, launch: { allowPrograms: ["bash"] } }, socket);
    const nested = await principals.hello({ kind: "agent", transport: "stdio", pid: 410, launch: { allowPrograms: ["*"], allowUpload: true } }, socket);
    if ("refused" in parent || "refused" in nested) throw new Error("refused");
    const grants = principals.launchGrantsFor(nested.connection);
    expect(grants.map((one) => `${one.permission}=${one.scope.join(",")}`)).toEqual(["program.start=bash"]);

    // And so the nested server's agent is refused python3, whatever its flags said.
    const ctx = {
      principals,
      stateDir: mkdtempSync(join(tmpdir(), "yam-nested-")),
      sessions: createSessionStore(),
      table,
      personViewLive: () => false,
    };
    const answer = await admit(ctx, nested.connection, "connect", { app: "python3", adapter: "process" });
    expect("refused" in answer).toBe(true);
    rmSync(ctx.stateDir, { recursive: true, force: true });
  });
});

/*
 * W4-13 (wave 4's scenario 8): an agent's `yam access os` was refused "Only a
 * person can do this, from Yam or from their own terminal: it changes what
 * agents may do." — of a read, which changes nothing. Every person-only call
 * hears this sentence (server.ts), the reads among them: the requests, the
 * grants, the log, the agents, the operating system's permissions. The
 * design keeps them a person's (§14.1's table: "person"), and an agent is
 * answered about itself only (§14.1, `access_status`).
 */
describe("what an agent is told of a person's call (W4-13)", () => {
  it("is true of a read as of a change: what it shows or changes, and that an agent hears only of itself", async () => {
    const { PERSON_ONLY } = await import("../src/access-point.js");
    expect(PERSON_ONLY).toMatch(/^Only a person can do this/);
    expect(PERSON_ONLY, "a read changes nothing").not.toMatch(/: it changes what agents may do/);
    expect(PERSON_ONLY).toMatch(/shows or changes/);
    expect(PERSON_ONLY).toMatch(/only about itself/);
  });
});

/*
 * W5-1134 (g9 on GNOME): with Yam's service gone, the tray's "Let agents act
 * again" was refused PERSON_ONLY, and the tray's first line was the agent's
 * sentence: "Only a person can do this, from Yam or from their own terminal:
 * … an agent is told only about itself." The refusal now carries a sentence
 * for the person beside it, in the error's details (the contract's details are
 * a free record), for Yam's own surfaces to show; the message an agent reads
 * stays as it was.
 */
describe("what a person is told when Yam's own call is refused as not theirs (W5-1134)", () => {
  it("says, in the person's words, that Yam could not tell it came from them, and where to do it", async () => {
    const { PERSON_ONLY, PERSON_ONLY_FOR_PERSON, personOnlyRefusal } = await import("../src/access-point.js");
    expect(PERSON_ONLY_FOR_PERSON).toBe("Yam could not tell that this came from you, so nothing was shown or changed. Do it again in Yam's window, or with yam access in your own terminal.");
    const refused = personOnlyRefusal("r_1");
    expect(refused.status).toBe("refused");
    expect(refused.error).toMatchObject({ code: "PERMISSION_REQUIRED", message: PERSON_ONLY, retryable: false, details: { kind: "excluded", permissions: [], forPerson: PERSON_ONLY_FOR_PERSON } });
    // A reason that is neither a terminal's nor a remote login's keeps the same words.
    expect(personOnlyRefusal("r_2", "it did not say it was the person").error.details).toMatchObject({ forPerson: PERSON_ONLY_FOR_PERSON });
  });

  it("from a remote login, says so and where to answer instead: not 'your own terminal' (W5-1027)", async () => {
    const { PERSON_ONLY, personOnlyRefusal } = await import("../src/access-point.js");
    const refused = personOnlyRefusal("r_1", "it runs in a remote login over ssh, and Yam does not take answers from one");
    expect(refused.error).toMatchObject({ message: PERSON_ONLY, retryable: false });
    expect(refused.error.details).toMatchObject({
      forPerson: "It runs in a remote login over ssh, and Yam does not take answers from one, so nothing was shown or changed. Answer in Yam's window, or in a terminal on this computer itself.",
    });
  });
});

/*
 * W5-1433 (the wave 5 re-verify, rm): `yam access deny` from an ssh -tt login
 * said "could not tell that this came from you", while approve and status
 * said the remote login's words: deny's and revoke's refusals were made with
 * no reason. Every person-only refusal the broker sends says the caller's.
 */
/*
 * W5-1434 (the wave 5 re-verify, rm runA/a-pair.txt, a-os-term.txt, 03-os-ssh.txt): with its output piped, in the
 * person's own Terminal, a refusal said "Do it again … with yam access in your own terminal", where the person was.
 */
describe("a refusal of a command that is not on a terminal says so, and what to do (W5-1434)", () => {
  it("names the side that is not a terminal and says to run it on its own", async () => {
    const { PERSON_ONLY, personOnlyRefusal } = await import("../src/access-point.js");
    const piped = personOnlyRefusal("r_1", "its output is not a terminal");
    expect(piped.error).toMatchObject({ message: PERSON_ONLY });
    expect(piped.error.details).toMatchObject({
      forPerson: "Its output is not a terminal, so nothing was shown or changed. Run it on its own in your terminal, with its output not piped to another program or a file, or do it in Yam's window.",
    });
    expect(personOnlyRefusal("r_2", "its input and output are not a terminal").error.details).toMatchObject({
      forPerson: "Its input and output are not a terminal, so nothing was shown or changed. Run it on its own in a terminal on this computer, or do it in Yam's window.",
    });
  });
});

describe("every person-only refusal says why the caller is not counted as the person (W5-1433)", () => {
  it("passes the connection's reason to each refusal, deny's and revoke's included", async () => {
    const { readFileSync } = await import("node:fs");
    const { fileURLToPath } = await import("node:url");
    const server = readFileSync(fileURLToPath(new URL("../src/server.ts", import.meta.url)), "utf8");
    const calls = [...server.matchAll(/personOnlyRefusal\(((?:[^()]|\(\))*)\)/g)].map((one) => one[1]);
    expect(calls.length).toBeGreaterThanOrEqual(3);
    for (const args of calls) expect(args).toMatch(/connection\.notAPerson$/);
  });
});
