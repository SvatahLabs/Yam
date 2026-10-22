/**
 * What `yam stop` says it let go of, in a person's words (design §8; W3A-30;
 * EX-04, REQ-CLI-9).
 *
 * A screen helper that died with its owner, or hung, leaves what it pressed
 * noted by X11's own names for the keys — a keysym, "Shift_L" — and the
 * buttons, "button 1". `yam stop` lets go of them and said so in those
 * names: "Let go of what an agent's screen helper still held: Shift_L,
 * button 1." (the look checker, wave 3b's verification, in the X11 image),
 * where the app, the cockpit and `yam access watch` say "Shift" and "the left
 * mouse button".
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "@svatah/yam-bindings-cli";

// What a helper's note names, let go of by a helper started for nothing else: as endHelpersStillHolding answers on Linux, and macOS's twin where `yam stop` calls it (W4-16).
vi.mock("@svatah/yam-adapter-display", async (importOriginal) => {
  const held = async () => ({ ended: [4242], released: [{ pid: 4242, names: ["Shift_L", "Control_R", "button 1"] }] });
  return { ...(await importOriginal<Record<string, unknown>>()), endHelpersStillHolding: held, macEndHelpersStillHolding: held };
});

const posix = process.platform === "linux" || process.platform === "darwin";
let root: string;
const saved: Record<string, string | undefined> = {};

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), "yam-stop-held-"));
  for (const name of ["YAM_BROKER_STATE_DIR", "YAM_STOP_REGISTRY", "YAM_TEST_REGISTRY"]) saved[name] = process.env[name];
  process.env["YAM_BROKER_STATE_DIR"] = join(root, "state");
  process.env["YAM_STOP_REGISTRY"] = join(root, "registry");
  process.env["YAM_TEST_REGISTRY"] = "1";
});
afterAll(() => {
  for (const [name, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  rmSync(root, { recursive: true, force: true });
});

describe("yam stop says what it let go of in a person's words", () => {
  it.runIf(posix)("names Shift, Ctrl and the left mouse button, not Shift_L, Control_R and button 1", async () => {
    const { accessCommand } = await import("../src/commands/access.js");
    const said: string[] = [];
    await accessCommand(parseArgs(["stop", "--registry", join(root, "registry")]), { out: (line: string) => void said.push(line), err: (line: string) => void said.push(line) });
    const line = said.find((one) => one.startsWith("Let go of"));
    expect(line).toBeDefined();
    expect(line).not.toMatch(/Shift_L|Control_R|button 1/);
    expect(line).toContain("Shift");
    expect(line).toContain("Ctrl");
    expect(line).toContain("the left mouse button");
  });
});
