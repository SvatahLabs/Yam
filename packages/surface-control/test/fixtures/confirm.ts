/**
 * Confirm an agent's configuration, as a person does once (design §5.3,
 * PA-06; D10): what its `--allow-program`, `--allow-app` and `--grant` flags
 * allow is asked about until then. Tests whose subject is something else —
 * holds, stops, Yam's exclusion — confirm the configuration of the agent they
 * drive first, so what they test is not D10's refusal.
 *
 * Written straight into the test's own broker state, as the confirm route
 * writes it: the file is the person's state (§17 T1), and a test owns its
 * state.
 */
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { accessBroker, type BrokerAddress } from "../../src/index.js";

export async function confirmAgent(address: BrokerAddress, stateDir: string): Promise<string> {
  const status = (await accessBroker(address, "GET", "/access")).body as { you?: { configuration?: string } };
  const configuration = status.you?.configuration;
  if (configuration === undefined) throw new Error(`no configuration in the agent's status: ${JSON.stringify(status)}`);
  const dir = join(stateDir, "access");
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  chmodSync(dir, 0o700);
  const path = join(dir, "confirmations.json");
  const kept = existsSync(path) ? (JSON.parse(readFileSync(path, "utf8")) as { confirmations: Array<{ configuration: string }> }).confirmations : [];
  writeFileSync(path, `${JSON.stringify({ schemaVersion: 1, confirmations: [...kept, { configuration, by: "a test, as the person", at: new Date().toISOString() }] })}\n`, { mode: 0o600 });
  chmodSync(path, 0o600);
  return configuration;
}
