/**
 * The tray's "Let agents act again", with Yam's service gone, asks through a
 * one-shot child of Yam's own executable (W5-1134; the coordinator's call,
 * option (b), 2026-11-04).
 *
 * g9 (s2, and continuation 2's s3 at scale 2): the resume connected from the
 * app's main process as {person, app}, and the registered broker refused it
 * PERSON_ONLY: personCheck (surface-control principals.ts, design §3.3) proves
 * the app channel by the connecting process's PARENT being Yam's executable,
 * which holds for the app's children and not for main itself. Agents stayed
 * stopped, and the tray's first line read the broker's agent-facing sentence,
 * "Only a person can do this … an agent is told only about itself."
 *
 * Main now runs the bundled `yam access resume` as it runs its other children,
 * with the registry and its own state dir, and says a refusal in the person's
 * words. The trust rule is not changed. The child here is an injected fake:
 * nothing spawns a real Yam against a real broker.
 */
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resumeWithoutService, type RunYam } from "../src/main/stop-direct.ts";

const AGENT_FACING = "Only a person can do this. Ask the person to do it in Yam or at a terminal; an agent is told only about itself.";

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "yam-c121-tray-resume-"));
  vi.stubEnv("YAM_BROKER_STATE_DIR", join(dir, "state"));
  vi.stubEnv("YAM_TEST_REGISTRY", "1");
});
afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(dir, { recursive: true, force: true });
});

function child(answer: { code: number | null; out?: string; err?: string }): { run: RunYam; asked: Array<{ args: readonly string[]; env: Readonly<Record<string, string>> }> } {
  const asked: Array<{ args: readonly string[]; env: Readonly<Record<string, string>> }> = [];
  return { asked, run: async (args, env) => (asked.push({ args, env }), { code: answer.code, out: answer.out ?? "", err: answer.err ?? "" }) };
}

describe("the tray's resume with the service gone asks through Yam's own executable (W5-1134)", () => {
  it("runs the bundled `yam access resume` once, with the registry and the app's state dir, as the app", async () => {
    const registry = join(dir, "registry");
    const yam = child({ code: 0, out: JSON.stringify({ ok: true, resumed: 1, waiting: 0 }) });
    const done = await resumeWithoutService({ registry, runYam: yam.run });
    expect(yam.asked).toEqual([{ args: ["access", "resume", "--json"], env: { YAM_STOP_REGISTRY: registry, YAM_BROKER_STATE_DIR: resolve(dir, "state"), YAM_PERSON_CHANNEL: "app" } }]);
    expect(done).toMatchObject({ ok: true, registry });
    expect(done.said).toBeUndefined();
    // Every path it used is the test's own.
    for (const path of Object.values(yam.asked[0]!.env).filter((one) => one.startsWith("/"))) expect(path.startsWith(dir)).toBe(true);
    expect(readdirSync(dir).every((one) => ["state", "registry"].includes(one))).toBe(true);
  });

  it("a broker's PERSON_ONLY is said in the person's words, never the agent's sentence", async () => {
    const yam = child({ code: 3, out: JSON.stringify({ ok: false, resumed: 0, waiting: 0, refused: AGENT_FACING }) });
    const done = await resumeWithoutService({ registry: join(dir, "registry"), runYam: yam.run });
    expect(done.ok).toBe(false);
    expect(done.said).not.toContain("Only a person");
    expect(done.said).not.toContain("an agent is told");
    expect(done.said).toBe("Agents stay stopped: a broker did not take this click as yours. To let them act again, run yam access resume in a terminal.");
  });

  it("a refusal said for the person is said as the broker said it", async () => {
    const again = "Agents stay stopped: they were stopped again after you chose to resume (by You (terminal)).";
    const done = await resumeWithoutService({ registry: join(dir, "registry"), runYam: child({ code: 3, out: JSON.stringify({ ok: false, resumed: 0, waiting: 0, refused: again }) }).run });
    expect(done).toMatchObject({ ok: false, said: again });
  });

  it("a child that did not finish, or said nothing Yam can read, is said too", async () => {
    const late = await resumeWithoutService({ registry: join(dir, "registry"), runYam: child({ code: null }).run });
    expect(late.ok).toBe(false);
    expect(late.said).toContain("Your resume is on its way");
    const garbled = await resumeWithoutService({ registry: join(dir, "registry"), runYam: child({ code: 1, err: "node: bad option" }).run });
    expect(garbled.ok).toBe(false);
    expect(garbled.said).toBe("Yam could not let agents act again: node: bad option");
  });

  /*
   * index.ts needs Electron, so its wiring is read: the tray's click alone
   * reaches the resume (c116's sender checks), and the child is the bundled
   * CLI on the Node runtime the app's other children run on.
   */
  const main = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "src", "main", "index.ts"), "utf8");
  it("main gives the tray's resume its child: the bundled CLI, run as the app's other children are", () => {
    const resumeAll = main.slice(main.indexOf("async function resumeAll"), main.indexOf("function showMainWindow"));
    expect(resumeAll).toContain("resumeEveryAgent(door(), fetch, runYam)");
    const runYam = main.slice(main.indexOf("const runYam: RunYam"), main.indexOf("const runYam: RunYam") + 1_200);
    expect(runYam).toMatch(/cli = cliPath\(\);/);
    expect(runYam).toMatch(/nodeRuntime\(cli\)/);
    expect(runYam).toMatch(/execFile\(runtime\.path, \[cli, \.\.\.args\]/);
    expect(runYam).toMatch(/\{ \.\.\.env, \.\.\.given \}/);
  });
});
