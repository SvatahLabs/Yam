/**
 * One answer to "which program does macOS hold", in the broker (D4, RC-2, YB-10).
 *
 * The owner's run: the accessibility adapter connected under a broker iTerm
 * had started, refused with "switch it on for Yam" while the screen said
 * macOS held another program, and `surface_targets` said `ready: true` for
 * it. The broker now refuses its connect in the screen's words, where macOS
 * holds a program that is not Yam, and its target is not ready, with why.
 */
import { afterEach, describe, expect, it, vi } from "vitest";

// A Mac, whose `sw_vers` answers: the accessibility probe's own question passes, so only the holder can make it not ready.
vi.mock("node:os", async (original) => ({ ...(await original<Record<string, unknown>>()), platform: () => "darwin" }));
vi.mock("node:child_process", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  execFile: (command: string, _args: unknown, _options: unknown, done: (error: Error | null, stdout: string, stderr: string) => void) =>
    command === "sw_vers" ? done(null, "26.0\n", "") : done(new Error(`no ${command} here`), "", ""),
}));

import { PermissionError, registerAdapterProbe, type AdapterProbeAnswer, type AgentSurface } from "@svatah/yam-surface";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createAdapterFactory, createSessionStore, dispatchConnect, dispatchTargets, writeAppOwner } from "../src/index.js";
import { forgetProbes } from "../src/probes.js";

type Holder = { program: string; path?: string; isYam: boolean };
const ITERM: Holder = { program: "iTerm", path: "/Applications/iTerm.app", isYam: false };
const YAM: Holder = { program: "Yam", path: "/Applications/Yam.app", isYam: true };

let screenHolder: Holder = ITERM;
registerAdapterProbe("display", async (): Promise<AdapterProbeAnswer> => ({
  present: screenHolder.isYam,
  checks: [{ name: "holder", ok: screenHolder.isYam, detail: `macOS holds ${screenHolder.program} to the permissions below`, holder: screenHolder }],
}));

/** An accessibility session whose holder is the screen helper's, as adapter-ax's is; its permission granted or not. */
function axSurface(holder: Holder, granted: boolean): { surface: AgentSurface; closed: () => boolean } {
  let open = false;
  let closed = false;
  const surface = {
    kind: "desktop",
    capabilities: () => ({}),
    open: async () => {
      open = true;
      if (!granted) throw new PermissionError(`The macOS Accessibility permission is not granted (denied) to ${holder.program}. Switch it on for ${holder.program}.`, { adapter: "ax" });
    },
    osHolder: () => (open ? holder : undefined),
    close: async () => {
      closed = true;
    },
  } as unknown as AgentSurface;
  return { surface, closed: () => closed };
}

async function connect(surface: AgentSurface): Promise<{ status: string; sessionId?: string; error?: { code?: string; message?: string; details?: Record<string, unknown>; next?: { kind?: string; sentence?: string } } }> {
  const sessions = createSessionStore();
  const answer = (await dispatchConnect({ sessions }, {
    app: "TextEdit",
    adapter: "ax",
    adapterFactory: createAdapterFactory(async () => surface, () => ["ax"]),
  })) as { status: string; sessionId?: string; error?: { code?: string; message?: string; details?: Record<string, unknown>; next?: { kind?: string; sentence?: string } } };
  expect(sessions.list?.() ?? []).toHaveLength(answer.status === "succeeded" ? 1 : 0);
  return answer;
}

describe("the broker refuses an accessibility session as it refuses the screen, while macOS holds another program (D4, YB-10)", () => {
  it("names the same holder as the screen's refusal, and says where to act", async () => {
    for (const granted of [false, true]) {
      const { surface, closed } = axSurface(ITERM, granted);
      const answer = await connect(surface);
      expect(answer.status, `granted ${String(granted)}`).toBe("refused");
      expect(answer.error?.code).toBe("PERMISSION_REQUIRED");
      expect(answer.error?.details).toMatchObject({ kind: "os", holder: "iTerm" });
      // The screen's own sentence, word for word where it names the holder.
      expect(answer.error?.next?.kind).toBe("tell-person");
      expect(answer.error?.next?.sentence).toMatch(/^macOS holds iTerm to the permissions for the screen, not Yam/);
      // Where to act: Yam's window, or the person's own terminal; never "switch it on for" the holder.
      expect(answer.error?.next?.sentence).toContain("In Yam's window");
      expect(answer.error?.next?.sentence).toContain("in your own terminal");
      expect(answer.error?.message).not.toMatch(/switch it on for/i);
      expect(answer.error?.message).not.toContain("dist/bin.js");
      expect(closed()).toBe(true);
    }
  });

  it("opens it, or refuses it for the permission, where the holder is Yam", async () => {
    expect((await connect(axSurface(YAM, true).surface)).status).toBe("succeeded");
    const denied = await connect(axSurface(YAM, false).surface);
    expect(denied.error?.code).toBe("PERMISSION_REQUIRED");
    expect(denied.error?.details?.["kind"]).not.toBe("os");
    expect(denied.error?.message).toContain("Switch it on for Yam");
  });
});

describe("an accessibility target is not ready while macOS holds another program (D4, YB-10)", () => {
  afterEach(() => forgetProbes());

  const axTarget = async (): Promise<{ ready?: boolean; reason?: string } | undefined> => {
    forgetProbes();
    const answer = (await dispatchTargets({ sessions: createSessionStore() }, { registeredAdapters: ["ax", "display"], adapter: "ax" })) as {
      result?: { targets?: Array<{ adapter?: string; ready?: boolean; reason?: string }> };
    };
    return answer.result?.targets?.find((one) => one.adapter === "ax");
  };

  it("says not ready, with the holder and where to act, under a terminal", async () => {
    screenHolder = ITERM;
    const target = await axTarget();
    expect(target?.ready).toBe(false);
    expect(target?.reason).toMatch(/^macOS holds iTerm to Accessibility here, not Yam/);
    expect(target?.reason).toContain("In Yam's window");
  });

  it("says ready under Yam", async () => {
    screenHolder = YAM;
    expect((await axTarget())?.ready).toBe(true);
  });

  it("with the app installed, says to open it by its path, not to run adopt-broker (YB-14)", async () => {
    screenHolder = ITERM;
    const bundle = join(mkdtempSync(join(tmpdir(), "yam-ax-holder-")), "Yam Test.app");
    mkdirSync(bundle, { recursive: true });
    const record = writeAppOwner({ pid: 999_999, startedAt: new Date().toISOString(), appPath: bundle });
    try {
      const target = await axTarget();
      expect(target?.ready).toBe(false);
      expect(target?.reason).toContain(`Open the Yam app (${bundle})`);
      expect(target?.reason).not.toContain("adopt-broker");
      const refused = await connect(axSurface(ITERM, true).surface);
      expect(refused.error?.next?.sentence).toContain(`Open the Yam app (${bundle})`);
      expect(refused.error?.next?.sentence).not.toContain("adopt-broker");
    } finally {
      rmSync(record, { force: true });
    }
  });
});
