/**
 * `yam ui` — the terminal cockpit (T9.4, REQ-TUI-1, LLD §13.7, §15).
 *
 *   yam ui [dir] [--screen flows|run|…] [--mode do|record] [--flow <file>] [--run <id>]
 *             [--story <name>] [--url <url> --token <t>] [--json]
 *             [--capture <ms>]
 *
 * > `yam ui` is a full authoring cockpit in the terminal: a standalone Ink
 * > application over the local service rendering the same screen model as the
 * > APP_DIR […]
 *
 * ## Its own service
 *
 * The LLD (§13.7) says the cockpit "opens or adopts a service exactly as the
 * app does". It does not adopt one (W5-731; c68 found it for W5-701): it
 * looks for no service already serving this directory. Unless it is given
 * one, it spawns its own `yam serve <dir> --port 0` (`openService`), reads
 * the url and token off its stdout, and stops it on quit (LLD §13.6). A
 * `--url`/`--token` pair, or `YAM_SERVICE_URL`/`YAM_SERVICE_TOKEN`, is the
 * one way to put it on a service that already runs — how an agent points the
 * cockpit at the service it has, and what
 * `tools/repo-checks/test/tui-pty.test.ts` uses. So the app's service and the
 * cockpit's are two: what the app records lives in the app's, and the
 * cockpit's Record follows its own (W5-701).
 *
 * The service is spawned rather than mounted in-process on purpose. `yam
 * serve` prints a handshake line and owns a port; a cockpit that had *become*
 * the service would be a second implementation of it, and `--json` would then be
 * printing a state no other client could reach.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import {
  EXIT,
  numberOption,
  stringOption,
  type CommandIo,
  type ExitCode,
  type ParsedArgs,
} from "@svatah/yam-bindings-cli";
import { resolve, dirname, join } from "node:path";

/**
 * The `yam` executable to spawn — **this package's**, not whatever is running.
 *
 * It used to prefer `process.argv[1]` whenever that ended in `bin.js` or `yam`,
 * on the reasoning that a process already running as `yam` knows where `yam` is.
 * That was true while there was one binary. `@svatah/yam-mcp`'s entry point is
 * also called `bin.js`, so when an agent's MCP server needed a broker it spawned
 * **itself** — `node …/yam-mcp/dist/bin.js surface broker` — which starts a
 * second MCP server, finds its stdin closed because the spawn ignores stdio,
 * and exits 0. The caller reports "The surface broker exited with 0 instead of
 * starting", and an agent cannot connect to anything at all unless a broker
 * happens to be running already.
 *
 * Nothing caught it because every suite starts a broker from the CLI first, on
 * purpose: `evals/self/yam-on-yam/run.mjs` explains at its top why the broker
 * must belong to the binary holding the macOS Accessibility grant. So the path
 * where the *server* is the first to need one was never taken.
 *
 * This module lives in the CLI package, so the built `bin.js` beside it is this
 * package's own — under `dist/` when bundled, and two levels up when this is
 * `src/` under a test runner. `argv[1]` is the last resort rather than the
 * first, for a tree that has not been built.
 */
export function yamBin(): string {
  /*
   * Resolved, not guessed at.
   *
   * "The `bin.js` beside this module" is right when this module is the CLI's
   * own bundle and wrong the moment a bundler copies this code somewhere else —
   * which is what `@svatah/yam-mcp` was doing, leaving a second copy of the CLI
   * whose neighbour was the MCP server's `bin.js`. Asking Node where the
   * package *is* cannot be fooled that way: it answers `dist/index.js` of the
   * one real `@svatah/yam`, and `bin.js` is its sibling.
   */
  try {
    const index = createRequire(import.meta.url).resolve("@svatah/yam");
    const sibling = join(dirname(index), "bin.js");
    if (existsSync(sibling)) return sibling;
  } catch {
    /* Not installed under that name — a source tree, or a bundle without it. */
  }
  const here = dirname(fileURLToPath(import.meta.url));
  const beside = [join(here, "bin.js"), join(here, "..", "..", "dist", "bin.js")].find((one) =>
    existsSync(one),
  );
  if (beside !== undefined) return beside;
  const argv = process.argv[1];
  if (argv !== undefined && /(^|\/)(bin\.js|yam)$/.test(argv)) return argv;
  return argv ?? "yam";
}

/** The one line `yam serve` prints when it is listening (LLD §13.6). */
export function parseHandshake(line: string): { url: string; token: string } | undefined {
  const match = /^yam serve listening url=(\S+) token=(\S+)$/m.exec(line);
  return match === null ? undefined : { url: match[1]!, token: match[2]! };
}

/** Start `yam serve` on this directory and wait for its handshake. */
async function openService(
  project: string,
): Promise<{ url: string; token: string; child: ChildProcess }> {
  const child = spawn(process.execPath, [yamBin(), "serve", project, "--port", "0"], {
    env: process.env,
  });
  let buffer = "";
  return await new Promise((done, fail) => {
    const timer = setTimeout(() => {
      child.kill("SIGTERM");
      fail(
        new Error(
          "`yam serve` printed no handshake within 30 s. Run it by hand to see what it says, " +
            "then point the cockpit at it with `yam ui --url <url> --token <token>`.",
        ),
      );
    }, 30_000);
    child.stdout?.on("data", (chunk) => {
      buffer += String(chunk);
      const found = parseHandshake(buffer);
      if (found !== undefined) {
        clearTimeout(timer);
        done({ ...found, child });
      }
    });
    /*
     * The service's stderr is its own diagnostics, and the cockpit owns the
     * screen — so it is swallowed while the cockpit draws and reported if the
     * handshake never comes. A line printed into an Ink render is a corrupted
     * frame.
     */
    child.stderr?.on("data", (chunk) => {
      buffer += String(chunk);
    });
    child.on("error", (error) => {
      clearTimeout(timer);
      fail(error);
    });
    child.on("exit", (code) => {
      clearTimeout(timer);
      fail(new Error(`\`yam serve\` exited ${code ?? "?"} before it was listening.\n${buffer}`));
    });
  });
}

export async function uiCommand(args: ParsedArgs, io: CommandIo): Promise<ExitCode> {
  if (args.options["tmux"] !== undefined) {
    return await (await import("./workspace.js")).workspaceCommand(args, io);
  }
  const project = resolve(args.command[1] ?? ".");
  const asJson = args.options["json"] !== undefined;

  /*
   * `--keys` needs no service and no terminal: it is the cockpit's key map, and
   * an agent asking what it may press should not have to start one (TV-07).
   */
  if (args.options["keys"] !== undefined) {
    const { printKeys } = await import("@svatah/yam-tui");
    printKeys((text) => io.out(text));
    return EXIT.ok;
  }

  /*
   * Session's mode is a screen parameter, so it is a deep link here as in the
   * app (TV-M01): `--screen session --mode record` opens Session's Record. It
   * was read nowhere, so the cockpit opened on Do and said nothing of the flag
   * it dropped (W5-714). A mode Session does not have, or a mode for a screen
   * with none, is refused before anything starts.
   */
  const mode = stringOption(args, "mode");
  if (mode !== undefined) {
    const screenGiven = stringOption(args, "screen");
    if (screenGiven !== undefined && screenGiven !== "session") {
      io.err(`--mode is for --screen session; the ${screenGiven} screen has no modes.`);
      return EXIT.usage;
    }
    const { SESSION_MODES } = await import("@svatah/yam-screens");
    if (!(SESSION_MODES as readonly string[]).includes(mode)) {
      io.err(`No mode "${mode}". Session has ${SESSION_MODES.length}: ${SESSION_MODES.join(", ")}.`);
      return EXIT.usage;
    }
  }

  const given = {
    url: stringOption(args, "url") ?? process.env["YAM_SERVICE_URL"],
    token: stringOption(args, "token") ?? process.env["YAM_SERVICE_TOKEN"],
  };

  let started: ChildProcess | undefined;
  let closePerson: () => void = () => undefined;
  let connection: { url: string; token: string };
  try {
    if (given.url !== undefined && given.token !== undefined) {
      connection = { url: given.url, token: given.token };
    } else {
      const opened = await openService(project);
      started = opened.child;
      connection = { url: opened.url, token: opened.token };
    }
  } catch (error) {
    io.err(error instanceof Error ? error.message : String(error));
    return EXIT.usage;
  }

  try {
    /*
     * Imported lazily, like every other command: `yam run` should not pay
     * for loading Ink and React, and `yam --help` should load nothing.
     */
    const { printJson, runUi, screenFrom } = await import("@svatah/yam-tui");
    const { YamClient } = await import("@svatah/yam-sdk");

    const screen = screenFrom(stringOption(args, "screen"));
    const params = {
      ...(mode === undefined ? {} : { mode }),
      ...(stringOption(args, "flow") === undefined ? {} : { file: stringOption(args, "flow")! }),
      ...(stringOption(args, "run") === undefined ? {} : { runId: stringOption(args, "run")! }),
      ...(stringOption(args, "story") === undefined ? {} : { story: stringOption(args, "story")! }),
      ...(stringOption(args, "select") === undefined
        ? {}
        : { selected: stringOption(args, "select")! }),
    };

    /*
     * The cockpit reaches the broker as the person at this terminal, when the
     * broker agrees (CA-U05): its access answers and the broker's access
     * events. `--json` does too for the Access screen, the one screen that
     * reads access (W2-29): run by a person in a terminal of their own it is
     * their view, with what waits for them, not a script's. Anywhere else —
     * standard input or output not a terminal, which the broker would refuse
     * as a person anyway — it asks the service, and starts no broker to be told.
     */
    const asPerson = !asJson || (screen === "access" && process.stdin.isTTY === true && process.stdout.isTTY === true);
    const reached = asPerson
      ? await (await import("../cockpit-access.js")).withPersonAccess(new YamClient(connection), io)
      : { service: new YamClient(connection), close: () => undefined };
    closePerson = reached.close;
    if (asJson) {
      const printed = await printJson({
        service: reached.service,
        connection: { url: connection.url, project },
        ...(screen === undefined ? {} : { screen }),
        params,
        out: (text) => io.out(text),
      });
      // A screen that did not load says why in what was printed, and that it did not in the exit code (W2-26).
      return printed.state.error === undefined ? EXIT.ok : EXIT.failed;
    }
    await runUi({
      service: reached.service,
      connection: { url: connection.url, project },
      ...(screen === undefined ? {} : { screen }),
      params,
      out: (text) => io.out(text),
      ...(numberOption(args, "capture") === undefined
        ? {}
        : { captureMs: numberOption(args, "capture")! }),
    });
    return EXIT.ok;
  } catch (error) {
    io.err(error instanceof Error ? error.message : String(error));
    return EXIT.failed;
  } finally {
    closePerson();
    // A service this command started is a service this command stops (§13.6).
    started?.kill("SIGTERM");
  }
}
