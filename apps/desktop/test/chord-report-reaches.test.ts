/**
 * GNOME's reason for the stop keys reaches what the app's screens read, whole,
 * with the command that frees them (W5-1061, main's half).
 *
 * ec2d07ef made the app report the chord as not registered on GNOME, with
 * GNOME's words and the gsettings command. The words were 281 characters for
 * GNOME's own default binding, and the broker's `chord` route keeps 200
 * (surface-control server.ts, `reason.slice(0, 200)`), so what Access and the
 * cockpit could show stopped at "…To keep the keys for Yam, run: " — the
 * command, the one thing a person could act on, never reached them.
 *
 * This sends the body the main process builds to a real broker in a temp
 * state directory of its own (YAM_TEST_REGISTRY, so its registry is under it
 * too), and reads the access status back (GET /access) as the app's screens read it.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { accessBroker, brokerStateDir, createAdapterFactory, generateToken, registryDir, startBroker, type ProcessFacts } from "@svatah/yam-surface-control";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { reportChord, type GnomeShortcut } from "../src/main/residency.ts";

const door = { url: "http://127.0.0.1:9", token: "t0k", secret: "s3cret" };

/** The body the main process posts for these GNOME shortcuts. */
async function bodyFor(found: readonly GnomeShortcut[]): Promise<Record<string, unknown>> {
  let body: Record<string, unknown> = {};
  await reportChord(door, true, async (_url, init) => {
    body = JSON.parse(String(init?.body)) as Record<string, unknown>;
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  }, "linux", found);
  return body;
}

const proc = (pid: number, parent: number, extra: Partial<ProcessFacts> = {}): ProcessFacts => ({
  pid, parent, start: `t${pid}`, executable: "/usr/bin/node", command: ["node"], session: 10, group: pid, terminal: 34816, foreground: pid, stdinTerminal: true, stdoutTerminal: true, ...extra,
});
const TREE = new Map([proc(1, 0, { session: 1, terminal: 0 }), proc(10, 1, { executable: "/bin/bash" }), proc(30, 10)].map((one) => [one.pid, one]));

/** What the broker's access status says of the chord after this body. */
async function chordAfter(body: Record<string, unknown>): Promise<{ registered?: boolean; reason?: string }> {
  const state = mkdtempSync(join(tmpdir(), "yam-chord-reaches-"));
  vi.stubEnv("YAM_BROKER_STATE_DIR", state);
  vi.stubEnv("YAM_TEST_REGISTRY", "1");
  onTestFinished(() => {
    vi.unstubAllEnvs();
    rmSync(state, { recursive: true, force: true });
  });
  // Every state path this test uses is its own.
  expect(brokerStateDir()).toBe(state);
  expect(registryDir().startsWith(state)).toBe(true);
  const token = generateToken();
  const broker = await startBroker({
    token,
    stateDir: state,
    processTable: { verifies: true, read: async (pid) => TREE.get(pid), ownsConnection: async (pid) => TREE.has(pid) },
    registeredAdapters: [],
    factory: createAdapterFactory(async () => undefined as never, () => []),
  });
  try {
    const person = { url: broker.url, token, instance: "chord-reaches", hello: { kind: "person" as const, channel: "terminal" as const, transport: "cli" as const, pid: 30 } };
    expect((await accessBroker(person, "POST", "/access/chord", body)).status).toBe(200);
    const status = (await accessBroker(person, "GET", "/access")).body as { stop?: { chord?: { registered?: boolean; reason?: string } } };
    return status.stop?.chord ?? {};
  } finally {
    await broker.close();
  }
}

describe("the chord's report on GNOME reaches the screens whole (W5-1061)", () => {
  it("GNOME's own default binding: the reason and its command arrive as the app wrote them", async () => {
    const body = await bodyFor([{ schema: "org.gnome.desktop.wm.keybindings", key: "cycle-panels-backward", rest: [] }]);
    const chord = await chordAfter(body);
    expect(chord.registered).toBe(false);
    expect(chord.reason).toBe(body["reason"]);
    expect(chord.reason).toMatch(/^GNOME/);
    expect(chord.reason).toContain("the other ways to stop");
    expect(chord.reason).toMatch(/gsettings set org\.gnome\.desktop\.wm\.keybindings cycle-panels-backward "\[\]"$/);
  });

  it("two shortcuts on the keys: what arrives is still whole, and names a way to find them", async () => {
    const body = await bodyFor([
      { schema: "org.gnome.desktop.wm.keybindings", key: "cycle-panels-backward", rest: [] },
      { schema: "org.gnome.shell.keybindings", key: "toggle-overview", rest: ["<Super>s", "<Alt>F1"] },
    ]);
    const chord = await chordAfter(body);
    expect(chord.reason).toBe(body["reason"]);
    expect(chord.reason).toMatch(/^GNOME/);
    expect(chord.reason).toMatch(/gsettings/);
    expect(chord.reason).not.toMatch(/run: $|;\s*$/);
  });
});
