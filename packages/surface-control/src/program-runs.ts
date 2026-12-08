/**
 * A command-line program, named by the program it runs under (Yam 0.2.13,
 * the spec's §4.1).
 *
 * Every `yam` command introduces itself once and exits, so before 0.2.13 each
 * was its own principal, "An unnamed program · command line · pid N": Codex
 * driving System Settings through 41 commands was 41 strangers, and Access
 * had nobody to show. The broker already reads the command's process chain;
 * the program responsible for it is found on that chain:
 *
 * 1. `yam` itself, interpreters, shells, the dynamic loader and the wrappers
 *    that only start something else (`login`, `sudo`, `env`, `timeout` …) are
 *    passed over;
 * 2. the first program known to be an agent (`AGENT_PROGRAMS`, by its
 *    executable's file name, or the script an interpreter runs) is the
 *    program: "Codex", "Claude Code";
 * 3. otherwise the outermost application bundle on the chain (macOS):
 *    "Terminal", "Visual Studio Code";
 * 4. otherwise the nearest program that was not passed over, by its file name.
 *
 * Its **run** is that process, by its pid and start time: every command whose
 * chain reaches it is the same program, with one id, one name, one budget and
 * one stop, until the process ends. A name is shown, never trusted: nothing
 * here allows anything by a name (D12).
 */
import { createHash } from "node:crypto";
import { AGENT_PROGRAMS, runsAnyCode } from "@svatah/yam-contract";
import type { ProcessFacts } from "./process-table.js";

/** What only starts or wraps another program, by executable file name: never the program itself. */
const WRAPPERS = /^(login|sudo|su|doas|env|timeout|gtimeout|nohup|nice|time|caffeinate|script|xargs|stdbuf|unbuffer|arch|yam|yam-cli|launchd|init|systemd|kernel_task)(\.exe)?$/i;

/** The command line's own suffix on every label: what a person reads after the program's name. */
export const COMMAND_LINE_SUFFIX = " (command line)";

export interface ProgramRun {
  /** The run's principal id: `u_` and a hash of the program's executable, pid and start time. */
  readonly id: string;
  /** What a person calls the program: "Codex", "Terminal". */
  readonly name: string;
  /** The name with the command line's suffix: "Codex (command line)". */
  readonly label: string;
  /** The process whose life is the run. */
  readonly root: ProcessFacts;
}

const fileName = (path: string): string => path.split(/[\\/]/).pop() ?? path;

/** The agent program a process is, by its executable or the script its interpreter runs. */
function agentProgram(facts: ProcessFacts): string | undefined {
  const names = [fileName(facts.executable)];
  // `node /usr/local/bin/claude`, `node …/codex.js`: the script an interpreter was handed.
  if (runsAnyCode(facts.executable) || facts.executable === "") {
    for (const arg of facts.command.slice(facts.executable === "" ? 0 : 1, 3)) {
      if (arg.startsWith("-")) continue;
      names.push(fileName(arg).replace(/\.(c|m)?js$/, ""));
    }
  }
  const lower = names.map((one) => one.toLowerCase().replace(/\.exe$/, ""));
  return AGENT_PROGRAMS.find((row) => row.executables.some((one) => lower.includes(one)))?.name;
}

/** The outermost application bundle an executable lies in, by its folder's name: `/Applications/Visual Studio Code.app/…` is "Visual Studio Code". */
export function bundleName(executable: string): string | undefined {
  const match = /(?:^|\/)([^/]+)\.app\//.exec(executable);
  return match?.[1];
}

/** Whether a process is one the chain passes over: `yam`, an interpreter, a shell, a wrapper, init. */
function passedOver(facts: ProcessFacts): boolean {
  if (facts.pid <= 1) return true;
  const file = fileName(facts.executable);
  if (file === "") return true;
  return runsAnyCode(file) || WRAPPERS.test(file);
}

/**
 * The program a command-line connection runs under, from its process chain
 * (the command first, then its parent, up to init), or `undefined` where
 * nothing on it names one, which keeps the label "an unnamed program".
 */
export function programRunOf(chain: readonly ProcessFacts[]): ProgramRun | undefined {
  const above = chain.slice(1);
  let found: { readonly facts: ProcessFacts; readonly name: string } | undefined;
  // 2. The first agent program on the chain.
  for (const facts of above) {
    if (facts.pid <= 1) break;
    const agent = agentProgram(facts);
    if (agent !== undefined) {
      found = { facts, name: agent };
      break;
    }
  }
  // 3. The outermost application bundle on the chain.
  if (found === undefined) {
    for (const facts of above) {
      if (facts.pid <= 1) break;
      const bundle = bundleName(facts.executable);
      if (bundle !== undefined) found = { facts, name: bundle };
    }
  }
  // 4. The nearest program the chain does not pass over.
  if (found === undefined) {
    const nearest = above.find((facts) => !passedOver(facts));
    if (nearest !== undefined) found = { facts: nearest, name: fileName(nearest.executable).replace(/\.exe$/i, "") };
  }
  if (found === undefined) return undefined;
  const { facts, name } = found;
  const hash = createHash("sha256").update(`${facts.executable}\u0000${facts.pid}\u0000${facts.start}`).digest("base64url").slice(0, 12);
  return { id: `u_${hash}`, name, label: `${name}${COMMAND_LINE_SUFFIX}`, root: facts };
}
