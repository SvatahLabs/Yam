/**
 * What the terminal says of the broker, in a person's words (W5-568).
 *
 * A command that needs the broker and finds none starts it, and said so:
 * "starting the surface broker; it holds your sessions between commands."
 * A person has no "surface broker"; the documents call it the broker, and the
 * command that runs it by hand is `yam surface broker`. Every line a person
 * reads now calls it Yam's background service and says what it does, and
 * where the person may need to run it by hand, adds that command once. No
 * test read these lines before.
 *
 * Run against a broker and a registry of this file's own.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { discoverBroker } from "@svatah/yam-surface-control";
import { connectToBroker } from "../src/commands/surface-control.js";
import { endWithThisProcess } from "./fixtures/ends-with.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const SOURCE = join(HERE, "..", "src", "commands", "surface-control.ts");
const posix = process.platform !== "win32";
const said: string[] = [];

let root: string;
let before: string | undefined;

beforeAll(async () => {
  if (!posix) return;
  before = process.env["YAM_BROKER_STATE_DIR"];
  root = mkdtempSync(join(tmpdir(), "yam-broker-words-"));
  process.env["YAM_BROKER_STATE_DIR"] = join(root, "state");
  endWithThisProcess({ stateDir: join(root, "state") });
  await connectToBroker({ out: () => undefined, err: (line: string) => void said.push(line) }, { registry: join(root, "registry") });
}, 60_000);

afterAll(() => {
  if (!posix) return;
  const broker = discoverBroker(join(root, "state"));
  if (broker !== undefined) {
    try {
      process.kill(broker.pid, "SIGTERM");
    } catch {
      // Gone already.
    }
  }
  if (before === undefined) delete process.env["YAM_BROKER_STATE_DIR"];
  else process.env["YAM_BROKER_STATE_DIR"] = before;
  rmSync(root, { recursive: true, force: true });
});

/**
 * Each line `surface-control.ts` can say to a person: what it writes to
 * standard error, what it throws, and what it says it waited for.
 */
function linesSaid(): string[] {
  const source = readFileSync(SOURCE, "utf8");
  const found: string[] = [];
  const said = /(?:io\.err\(|throw new Error\(|waitingFor = )([\s\S]*?)(?:\);|;\n)/g;
  // What a line interpolates is a value, not words: `${broker.url}` is an address.
  for (const one of source.matchAll(said)) found.push(one[1]!.replace(/\$\{[^}]*\}/g, "…").replace(/\\`/g, "`").replace(/\s+/g, " "));
  return found;
}

describe("the terminal calls the broker Yam's background service (W5-568)", () => {
  it.runIf(posix)("says it is starting Yam's background service, and what it does", () => {
    expect(said).toContain("Starting Yam's background service; it keeps your sessions open between commands.");
    expect(said.join("\n")).not.toMatch(/broker/i);
  });

  it("names no broker in a line a person reads, but for the command that runs it by hand", () => {
    const lines = linesSaid();
    expect(lines.length).toBeGreaterThan(8);
    const broker = lines.filter((one) => /broker/i.test(one.replace(/`yam surface broker`/g, "")));
    expect(broker).toEqual([]);
    // Where a line sends the person to run it by hand, it names that command once.
    for (const one of lines.filter((line) => line.includes("yam surface broker"))) expect(one.split("yam surface broker").length, one).toBe(2);
  });
});
