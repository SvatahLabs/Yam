/**
 * The whole window in jsdom, on the screen model's fake service (wave 2U's
 * fixes; the shape of the wave 2U verification's own harness).
 *
 * A component drawn on its own is drawn with whatever props a test gives it,
 * and the defects this is for live between the parts: a request arrives as the
 * broker's event and goes where the shell puts it; a button runs through the
 * shell's `runAction`; a key reaches the shell's handler; a load and an event
 * race in the shell's state. So the request arrives here as it does in the
 * app — `fake.emit`, the service's stream — and what the broker answers next
 * is whatever the test has put in `responses.access` by then.
 *
 * Not a test file (`*.test.tsx` is what vitest collects): the tests that use
 * it import it.
 */
import { expect } from "vitest";
import { act, render, waitFor, type RenderResult } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { fakeService, type FakeResponses, type FakeService } from "@svatah/yam-screens";
import { Shell } from "../src/renderer/shell/Shell.js";
import { SmallWindow } from "../src/renderer/SmallWindow.js";
import type { ServiceClient } from "../src/renderer/client.js";
import type { StopWithoutService } from "../src/renderer/stop-without-service.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const FIXTURES = JSON.parse(
  readFileSync(join(HERE, "..", "..", "..", "packages", "screens", "test", "fixtures", "fixtures-project.json"), "utf8"),
) as FakeResponses;

type Raw = Record<string, unknown>;
export type AccessAnswers = NonNullable<FakeResponses["access"]>;

/** A person on the app channel, as the broker names them. */
export const YOU = { kind: "person", label: "You (Yam)", channel: "app" };

/** A request waiting for a person's answer, as the broker sends it: `start <program>`, asked by `principal`. */
export const pending = (id: string, program = "uptime", principal = "p_one"): Raw => ({
  id,
  principal,
  asks: [{ permission: "program.start", scope: [program] }],
  preview: [`start ${program}`],
  reason: { text: `check ${program}`, by: "agent" },
  risk: "high",
  status: "pending",
  expiresAt: "2099-12-09T18:59:00.000Z",
});

/** The broker's `GET /access` for a person, with whatever a test changes. */
export const status = (change: Raw = {}): Raw => ({
  you: YOU,
  stopped: false,
  views: { app: true },
  brokers: [],
  holds: [],
  shares: [],
  recent: [],
  yamDrivers: [],
  grants: [],
  requests: [],
  ...change,
});

/** One agent connected, unpaired: the asker of `pending`'s requests. */
export const AGENTS = { agents: [{ id: "p_one", label: "one (MCP)", connected: true, transport: "stdio", verified: true, paired: false, holder: "one (MCP)" }] };

/** What the broker answers: a person, the given requests, nobody driving Yam unless a test says so. */
export const access = (change: Raw = {}): AccessAnswers => ({ status: status(change), agents: AGENTS, os: { rows: [] } });

/** The preload bridge, as much of it as the shell calls. */
/**
 * What the main process does with the window's stop, unless a test gives its
 * own (W5-1000, W5-1044): it writes the stop, then tells the service — here
 * the fake one, which answers or refuses as the test says.
 */
const thenTheService = (fake: { postAccessStop: (body?: unknown) => Promise<unknown> }): StopWithoutService => async (body) => {
  // A service that cannot be reached is passed over: the brokers are told, and the stop is said (W5-1000).
  const answer = (await fake.postAccessStop(body).catch((error: unknown) => {
    if (error instanceof TypeError) return undefined;
    throw error;
  })) as Record<string, unknown> | undefined;
  const stopped = body.agent ?? "every agent";
  return { ok: true, stopped, at: new Date().toISOString(), brokers: 1, told: 1, said: stopped === "every agent" ? "Stopped every agent." : `Stopped ${stopped}.`, ...(typeof answer === "object" && answer !== null ? answer : {}) };
};

/** The window's listeners for a stop main wrote with the service gone (W5-1063). */
const onDisk = new Set<(said: string) => void>();

/** Main's `access:stopped-on-disk`, as it sends it after the stop keys or the tray's Stop with the service gone (W5-1063). */
export function stoppedOnDisk(said: string): void {
  act(() => {
    for (const listener of onDisk) listener(said);
  });
}

/** The window's listeners for a resume main wrote with the service gone (W5-1202). */
const resumedDisk = new Set<(said: string) => void>();

/** Main's `access:resumed-on-disk`, as it would send it after the tray's "Let agents act again" with the service gone (W5-1202). */
export function resumedOnDisk(said: string): void {
  act(() => {
    for (const listener of resumedDisk) listener(said);
  });
}

function installBridge(stopWithoutService: StopWithoutService, setup?: { readonly underway: boolean; readonly tried: boolean }): void {
  Object.defineProperty(window, "yam", {
    configurable: true,
    value: {
      stopWithoutService,
      openProject: async () => ({ url: "http://127.0.0.1:1", token: "t", project: "/tmp/yam-shell-harness", adopted: false }),
      serviceInfo: async () => null,
      pickFile: async () => null,
      preferences: async () => ({ theme: "system", window: { width: 1280, height: 800 }, recentProjects: [], notifications: "unknown", ...(setup === undefined ? {} : { setup }) }),
      onServiceLog: () => () => undefined,
      onStoppedOnDisk: (listener: (said: string) => void) => {
        onDisk.add(listener);
        return () => onDisk.delete(listener);
      },
      onResumedOnDisk: (listener: (said: string) => void) => {
        resumedDisk.add(listener);
        return () => resumedDisk.delete(listener);
      },
      onTheme: () => () => undefined,
      onServiceOpened: () => () => undefined,
    },
  });
}

export interface Mounted extends RenderResult {
  readonly fake: FakeService;
  /** What the broker answers from now on: change `access` to change it. */
  readonly responses: FakeResponses & { access: AccessAnswers };
  /** One of the broker's events, as the service streams it to the window. */
  fire(event: Raw & { kind: string }): void;
  /** The event stream ending, as it does when the service is killed (W5-700). */
  dropStream(error?: Error): void;
  /** The event stream open again, as it is when the service is back (W5-730). */
  reopenStream(): void;
  /** The service methods called so far, by name. */
  called(): string[];
  /** The requests an approval was sent for, in order. */
  approved(): string[];
}

function mounted(view: RenderResult, fake: FakeService, responses: FakeResponses & { access: AccessAnswers }): Mounted {
  return {
    ...view,
    fake,
    responses,
    fire: (event) => act(() => fake.emit(event as never)),
    dropStream: (error) => act(() => fake.drop(error)),
    reopenStream: () => act(() => fake.reopen()),
    called: () => fake.calls.map((one) => one.method),
    approved: () => fake.calls.filter((one) => one.method === "postAccessRequestsByIdApprove").map((one) => String(one.args[0])),
  };
}

/**
 * What the chip says before the window's Access has answered: "Checking
 * access…" (W3A-45) — and, before that, the quiet state's words, which it
 * said then as well.
 */
const UNANSWERED = /^Access: (No agents|Checking access…)$/;

/** What mounting waits for: by default, the window's Access answered; `answered: false` for a test of the wait itself. */
interface MountOptions {
  readonly answered?: boolean;
  /** The sessions and targets the service answers, where a test needs some open (W5-332). */
  readonly surface?: FakeResponses["surface"];
  /** The directory the window opened, and whether it is the private Surfaces workspace (T14), for what reopens it (W5-875). */
  readonly project?: string;
  readonly projectless?: boolean;
  readonly onOpenProject?: (directory: string) => void;
  /** The main process's stop with the service gone (W5-1000). */
  readonly stopWithoutService?: StopWithoutService;
  /** Set up's progress as Yam's preferences keep it (0.2.6). */
  readonly setup?: { readonly underway: boolean; readonly tried: boolean };
}

/**
 * The main window, on Session, once Session and the window's Access have
 * loaded — which the chip says when the broker's answers have an agent or a
 * request in them, as `access()`'s do.
 */
export async function mountShell(answers: AccessAnswers, options: MountOptions = {}): Promise<Mounted> {
  const responses = { ...FIXTURES, ...(options.surface === undefined ? {} : { surface: options.surface }), access: answers } as FakeResponses & { access: AccessAnswers };
  const fake = fakeService(responses);
  installBridge(options.stopWithoutService ?? thenTheService(fake as unknown as { postAccessStop: (body?: unknown) => Promise<unknown> }), options.setup);
  const view = render(
    <Shell
      client={fake as unknown as ServiceClient}
      project={options.project ?? "/tmp/yam-shell-harness"}
      serviceUrl="http://127.0.0.1:1"
      {...(options.projectless === undefined ? {} : { projectless: options.projectless })}
      {...(options.onOpenProject === undefined ? {} : { onOpenProject: options.onOpenProject })}
    />,
  );
  if (options.answered !== false) await waitFor(() => expect(view.container.querySelector("#access-chip")?.getAttribute("aria-label") ?? "").not.toMatch(UNANSWERED));
  await waitFor(() => expect(view.container.querySelector("#workspace")?.textContent ?? "").not.toContain("Loading"));
  return mounted(view, fake, responses);
}

/** The small window (`?small=1`, a desktop with no tray), once its Access has loaded. */
export async function mountSmall(answers: AccessAnswers, options: MountOptions = {}): Promise<Mounted> {
  const responses = { ...FIXTURES, access: answers } as FakeResponses & { access: AccessAnswers };
  const fake = fakeService(responses);
  installBridge(options.stopWithoutService ?? thenTheService(fake as unknown as { postAccessStop: (body?: unknown) => Promise<unknown> }));
  const view = render(<SmallWindow client={fake as unknown as ServiceClient} />);
  if (options.answered !== false) await waitFor(() => expect(view.container.querySelector("#access-chip")?.getAttribute("aria-label") ?? "").not.toMatch(UNANSWERED));
  return mounted(view, fake, responses);
}

/** Let promises and effects settle. */
export async function settle(ms = 30): Promise<void> {
  await act(async () => await new Promise((done) => setTimeout(done, ms)));
}

/**
 * The clock a request's click guard reads (`Date.now`), held still and moved
 * by hand: "a click 40 ms after it appeared" is then 40 ms whatever else the
 * machine is doing, and waiting out the guard takes no time.
 */
export function holdClock(): { advance(ms: number): void; release(): void } {
  const real = Date.now;
  let now = real();
  Date.now = () => now;
  return {
    advance: (ms) => {
      now += ms;
    },
    release: () => {
      Date.now = real;
    },
  };
}

/** Every answer drawn under `root` that allows: its buttons whose label starts "Allow". */
export function allows(root: ParentNode): HTMLButtonElement[] {
  return [...root.querySelectorAll<HTMLButtonElement>("button")].filter((one) => /^Allow/.test(one.textContent ?? ""));
}
