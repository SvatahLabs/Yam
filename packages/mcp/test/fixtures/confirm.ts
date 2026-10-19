/**
 * Confirm an MCP agent's configuration, as a person does once (design §5.3,
 * PA-06; D10): what its `--allow-program`, `--allow-app` and `--grant` flags
 * allow is asked about until then. A test whose subject is something else —
 * a program it starts, a secret it types, a stop — confirms the agent it
 * drives first, so what it tests is not D10's refusal.
 *
 * The agent's own `access_status` names its configuration; the confirmation is
 * written into the test's broker state as the confirm route writes it — the
 * file is the person's state (§17 T1), and a test owns its state.
 */
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { accessBroker } from "@svatah/yam-surface-control";

export async function confirmClient(client: Client, stateDir: string | undefined = process.env["YAM_BROKER_STATE_DIR"]): Promise<string> {
  if (stateDir === undefined) throw new Error("no broker state to confirm in");
  const result = (await client.callTool({ name: "access_status", arguments: {} })) as { content: Array<{ text?: string }> };
  const status = JSON.parse(result.content[0]?.text ?? "{}") as { you?: { configuration?: string } };
  const configuration = status.you?.configuration;
  if (configuration === undefined) throw new Error(`no configuration in the agent's status: ${JSON.stringify(status)}`);
  confirmConfiguration(stateDir, configuration);
  return configuration;
}

/** Record a configuration as confirmed in a broker's state. */
export function confirmConfiguration(stateDir: string, configuration: string): void {
  const dir = join(stateDir, "access");
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  chmodSync(dir, 0o700);
  const path = join(dir, "confirmations.json");
  const kept = existsSync(path) ? (JSON.parse(readFileSync(path, "utf8")) as { confirmations: Array<{ configuration: string }> }).confirmations : [];
  writeFileSync(path, `${JSON.stringify({ schemaVersion: 1, confirmations: [...kept, { configuration, by: "a test, as the person", at: new Date().toISOString() }] })}\n`, { mode: 0o600 });
  chmodSync(path, 0o600);
}

/** The same, for an agent that calls the broker itself: its own status names its configuration. */
export async function confirmAddress(address: Parameters<typeof accessBroker>[0], stateDir: string): Promise<string> {
  const status = (await accessBroker(address, "GET", "/access")).body as { you?: { configuration?: string } };
  const configuration = status.you?.configuration;
  if (configuration === undefined) throw new Error(`no configuration in the agent's status: ${JSON.stringify(status)}`);
  confirmConfiguration(stateDir, configuration);
  return configuration;
}
