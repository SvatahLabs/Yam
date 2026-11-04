/**
 * The agent's own Stop, with Yam's service gone, says the agent's name
 * (W5-1064).
 *
 * g8 (s1d on-own): Access's Stop on one agent said "Stopped p_yY8ONS77sWed."
 * in the foot: the principal's id, which the stop is written under, where the
 * chip and Access say "claude-code". The stop is still written under the id;
 * the words say the name the window gave with it.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { brokerStateDir, readStop, registryDir } from "@svatah/yam-surface-control";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { stopEveryAgent } from "../src/main/residency.ts";

const ID = "p_yY8ONS77sWed";
const noHelpers = async (): Promise<{ ended: number[]; released: Array<{ pid: number; names: string[] }> }> => ({ ended: [], released: [] });

function ownState(): string {
  const root = mkdtempSync(join(tmpdir(), "yam-w5-1064-"));
  vi.stubEnv("YAM_BROKER_STATE_DIR", join(root, "own"));
  vi.stubEnv("YAM_TEST_REGISTRY", "1");
  vi.stubEnv("YAM_STOP_REGISTRY", undefined);
  onTestFinished(() => {
    vi.unstubAllEnvs();
    rmSync(root, { recursive: true, force: true });
  });
  // Every state path the stop uses is this test's own.
  expect(brokerStateDir().startsWith(root)).toBe(true);
  expect(registryDir().startsWith(root)).toBe(true);
  return root;
}

describe("the agent's own Stop with the service gone (W5-1064)", () => {
  it("says the agent's name, and writes the stop under its id", async () => {
    ownState();
    const done = await stopEveryAgent(undefined, "app", fetch, { agent: ID, name: "claude-code", endHelpers: noHelpers });
    expect(done.said).toBe("Stopped claude-code.");
    expect(done.stopped).toBe(ID);
    expect(readStop(brokerStateDir()).agents).toContain(ID);
  });

  it("a stop given no name still says what it stopped", async () => {
    ownState();
    const done = await stopEveryAgent(undefined, "app", fetch, { agent: ID, endHelpers: noHelpers });
    expect(done.said).toBe(`Stopped ${ID}.`);
  });
});
