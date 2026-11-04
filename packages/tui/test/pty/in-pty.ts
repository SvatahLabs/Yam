/**
 * The cockpit in a real pseudo-terminal, over a fake service: `script(1)` with
 * `stty` setting its size, as `tools/repo-checks/test/tui-pty.test.ts` draws
 * one, and the built package drawing into it (`cockpit-in-pty.mjs`). What a
 * person sees at a terminal's size is what this reads back (W5-712).
 */
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
export const PACKAGE = join(HERE, "..", "..");
const CHILD = join(HERE, "cockpit-in-pty.mjs");
export const SCREENS = join(PACKAGE, "..", "screens", "test", "fixtures");
export const hasScript = spawnSync("script", ["-h"], { encoding: "utf8" }).status !== null;

/** A fixture file of the screens package. */
export const fixture = <T = Record<string, unknown>>(name: string): T => JSON.parse(readFileSync(join(SCREENS, name), "utf8")) as T;

const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;
/** Every time in `value` moved by `by` milliseconds, so a fixture's request waits now rather than went away. */
export const movedBy = (value: unknown, by: number): unknown =>
  typeof value === "string" && ISO.test(value)
    ? new Date(Date.parse(value) + by).toISOString()
    : Array.isArray(value)
      ? value.map((one) => movedBy(one, by))
      : value !== null && typeof value === "object"
        ? Object.fromEntries(Object.entries(value).map(([key, one]) => [key, movedBy(one, by)]))
        : value;

/*
 * g4's request (W5-712), from a real broker's answer on Linux
 * (access-linux-3b.json's batch): the click in gedit, the screen already
 * allowed, so it asks to point and to type. Its times are moved to now, so it
 * waits rather than went away.
 */
export function g4Request(): Record<string, unknown> {
  const batch = fixture<Record<string, { status: Record<string, unknown>; agents: unknown; os: unknown }>>("access-linux-3b.json")["batch"]!;
  const requests = (batch.status["requests"] as Array<Record<string, unknown>>).filter((one) => one["status"] === "pending");
  const asked = requests.map((one) => ({ ...one, asks: (one["asks"] as Array<{ permission: string }>).filter((ask) => ask.permission !== "screen.view") }));
  const by = Date.now() - Date.parse(String(requests[0]!["createdAt"]));
  return { ...fixture("fixtures-project.json"), access: movedBy({ status: { ...batch.status, requests: asked, recent: [] }, agents: batch.agents, os: batch.os }, by) };
}

/*
 * An act allowed once that waits for the person's hands (W5-740; c69's): a
 * paired Claude Code's click in TextEdit, its Allow once spent on a grant of
 * one batch, and the person's hand on the keyboard just now.
 */
export function actWaiting(): Record<string, unknown> {
  const now = Date.now();
  const waits = fixture<Record<string, { status: Record<string, unknown>; agents: unknown; os: unknown }>>("access-allowed-waits.json")["macAllowedWaits"]!;
  const grant = { id: "g_waiting", principal: "p_claude", permission: "input.pointer", scope: ["TextEdit"], effect: "allow", lifetime: { kind: "once", batch: "sha256:click" }, attendance: "attended", origin: "approval", createdBy: "You (app)", createdAt: new Date(now).toISOString() };
  const presence = [{ session: "s_display", detectable: true, lastAt: new Date(now).toISOString(), pausedUntil: new Date(now + 600_000).toISOString(), allowed: { request: "ar_allowed", by: "Claude Code (MCP)", agent: "p_claude", paired: true } }];
  return { ...fixture("fixtures-project.json"), access: { status: { ...waits.status, grants: [grant], presence }, agents: waits.agents, os: waits.os } };
}

/* A person's pause that is current (W5-660): their hand on the keyboard just now, agents waiting until it has been off for 3 seconds. */
export function paused(): Record<string, unknown> {
  const now = Date.now();
  const person = fixture<{ status: Record<string, unknown>; agents: unknown; os: unknown }>("access-person.json");
  const presence = [{ session: "s_1", detectable: true, lastAt: new Date(now).toISOString(), pausedUntil: new Date(now + 600_000).toISOString() }];
  return { ...fixture("fixtures-project.json"), access: { status: { ...person.status, requests: [], holds: [], presence }, agents: person.agents, os: person.os } };
}

/** What the cockpit drew last, as text, into a pseudo-terminal of this size, with `keys` pressed one by one after its first frames. */
export function drawnInPty(responses: unknown, size: { columns: number; rows: number }, options: { screen?: string; keys?: string; captureMs?: number; broker?: boolean } = {}): string {
  const folder = mkdtempSync(join(tmpdir(), "yam-tui-pty-"));
  try {
    const answers = join(folder, "answers.json");
    writeFileSync(answers, JSON.stringify(responses));
    const quote = (one: string): string => `'${one.replace(/'/g, "'\\''")}'`;
    const keys = options.keys ?? "";
    const capture = options.captureMs ?? (keys === "" ? 2_500 : 3_000 + keys.length * 300);
    // With `broker`, a take-back is answered as a broker answers it (c70's three events; W5-886).
    const command = [process.execPath, options.broker === true ? join(HERE, "cockpit-broker-in-pty.mjs") : CHILD, answers, options.screen ?? "access", String(capture), keys, "1500"].map(quote).join(" ");
    const inside = `stty cols ${size.columns} rows ${size.rows}; ${command}`;
    // macOS's `script` is BSD's; Linux's is util-linux's, which takes the command with -c and the log file last.
    const args = process.platform === "darwin" ? ["-q", "/dev/null", "/bin/sh", "-c", inside] : ["-q", "-e", "-c", inside, "/dev/null"];
    const result = spawnSync("script", args, {
      encoding: "utf8",
      cwd: PACKAGE,
      // Never a pipe: `script` calls `tcgetattr` on its own stdin and refuses one.
      stdio: ["ignore", "pipe", "pipe"],
      timeout: capture + 30_000,
      env: { ...process.env, COLUMNS: String(size.columns), LINES: String(size.rows), FORCE_COLOR: "1", TERM: "xterm-256color" },
      maxBuffer: 32 * 1024 * 1024,
    });
    const plain = `${result.stdout ?? ""}${result.stderr ?? ""}`
      // eslint-disable-next-line no-control-regex
      .replace(/\u001b\[[0-9;?]*[A-Za-z]/g, "")
      // eslint-disable-next-line no-control-regex
      .replace(/\u001b[()][A-Z0-9]/g, "")
      .replace(/\r/g, "");
    return lastFrame(plain);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

/**
 * The last frame in a pseudo-terminal's text (W5-884): each starts with the
 * status line, " yam " and the screen's name, whole or cut ("Acce…"); "run yam
 * access log" is not one. Without the "^D" and backspaces the terminal echoes
 * when script(1)'s input ends: a terminal draws over them.
 */
export function lastFrame(plain: string): string {
  // eslint-disable-next-line no-control-regex
  const text = plain.replace(/\^D\u0008\u0008/g, "");
  const starts = [...text.matchAll(/ yam [A-Z][a-z]*(?: |…)/g)].map((one) => one.index);
  return text.slice(starts.at(-1) ?? 0);
}

/** A pane's words, between its borders, from its title down: the panes beside it share its rows. The cursor's bar and the scrollbar are not words. */
export function paneWords(frame: string, title: string): string {
  return paneRows(frame, title)
    .map((row) => row.replace(/[▌▓░]/g, " "))
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
}

/** A pane's rows, between its borders, from its title down to its bottom border. */
export function paneRows(frame: string, title: string): string[] {
  const lines = frame.split("\n");
  const top = lines.findIndex((line) => line.includes(title));
  if (top < 0) return [];
  const column = lines[top]!.split(/[│┃]/).findIndex((part) => part.includes(title));
  const bottom = lines.findIndex((line, at) => at > top && /[└┗]/.test(line.split(/[│┃]/)[column] ?? "└"));
  return lines.slice(top, bottom < 0 ? undefined : bottom).map((line) => line.split(/[│┃]/)[column] ?? "");
}

/*
 * Two agents of one name and no folder (W5-839; c77): actWaiting's, and a
 * second Claude Code that connected four minutes after the first.
 */
export function twoOfOneName(): Record<string, unknown> {
  const now = Date.now();
  const responses = actWaiting() as { access: { agents: { agents: Array<Record<string, unknown>> } } };
  const at = (minutes: number): string => new Date(now - minutes * 60_000).toISOString();
  const first = responses.access.agents.agents.map((one) => (String(one["id"]).endsWith("_claude") ? { ...one, since: at(5) } : one));
  const second = first
    .filter((one) => String(one["id"]).endsWith("_claude"))
    .map((one) => ({ ...one, id: `${String(one["id"])}2`, agent: "a_claude2", configuration: "cfg_claude2", since: at(1) }));
  return { ...responses, access: { ...responses.access, agents: { ...responses.access.agents, agents: [...first, ...second] } } };
}
