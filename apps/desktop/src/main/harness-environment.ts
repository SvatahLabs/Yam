/**
 * BN-3: the installed Yam takes nothing it starts from its environment.
 *
 * Three variables choose what a Yam app starts:
 *
 * | Variable | Read in | What it chooses |
 * |---|---|---|
 * | `YAM_CLI` | `index.ts` `cliPath()` | the script the app's Node runs as the service and the broker |
 * | `YAM_NODE` | `@svatah/yam-service` `resolveNodeRuntime` | the program that runs it |
 * | `YAM_MCP_TEST_COMMAND` | `@svatah/yam-service` `mcpTestCommand` | what "Test the connection" starts |
 *
 * A program running as the person can set one for the login session
 * (`launchctl setenv`) or for one start (`open --env`) and have Yam opened.
 * Yam.app then starts the named script or program itself, so Yam.app is its
 * responsible process and macOS answers for it as Yam: the same grant BN-1's
 * launch constraint closes, by a shorter route, and the constraint does not
 * cover it (the responsible process is Yam). Measured on macOS 27.2.1 on
 * 2026-12-24 with Screen Recording and Accessibility on for Yam: with
 * `YAM_NODE`, and with `YAM_CLI`, the named program took a picture of the
 * screen as Yam's child.
 *
 * So the packaged macOS build drops the three from its own environment as its
 * first act (the owner, 2026-12-24: "Broker row and BN-3"). Dropped, not only
 * unread here: the service, the broker and every other child inherit this
 * process's environment, and two of the three are read in theirs.
 *
 * **The test build keeps them.** The suites that drive a packaged app point
 * it at the workspace's CLI (`test/shell.spec.ts`, `test/record-in-do.spec.ts`)
 * and at a test command of their own.
 *
 * **How the two are told apart: the bundle id in the build's own
 * `Info.plist`.** Reasons:
 *
 * - It is fixed when the build is packaged (`forge.config.ts`,
 *   `YAM_APP_TEST_BUILD=1` at package time) and nothing at run time sets it:
 *   no variable, no switch, no file outside the bundle. A way in that a
 *   program could set when it starts Yam would be the same hole again.
 * - It is the identity macOS holds a build to its permissions by, with its
 *   signature. The test build's id is its own, so it has none of the
 *   installed Yam's permissions, and keeping the variables there gives
 *   another program nothing of Yam's.
 * - It needs no new build flag and no second copy of the main bundle: the
 *   packager already writes it, and `bundleIdOf` already reads it.
 *
 * Only the test build's exact id keeps them. Any other id, and one that
 * cannot be read, is treated as the installed Yam.
 *
 * What this does not close: a copy of Yam.app whose files were changed
 * (its `Info.plist`, or `bin.js` itself). Whoever can do that needs no
 * variable. That is the same-user limit of BN-2 and design §17, not this one.
 *
 * Linux and Windows builds are left as they were: there the system gives Yam
 * no permission of its own that a child would inherit, and the packaged
 * builds the desktop gate drives there are started with `YAM_CLI`.
 *
 * A person with an unusual layout loses the `YAM_NODE` override in the
 * installed macOS app. The app there runs on the Node inside it, so it has no
 * use for one; `yam` in a terminal still reads it, and there the terminal is
 * the responsible program.
 */
import { TEST_BUNDLE_ID } from "../../build/packaged-name.js";

/** The variables that choose what the app starts. */
export const HARNESS_VARIABLES = ["YAM_CLI", "YAM_NODE", "YAM_MCP_TEST_COMMAND"] as const;

/** What a build knows of itself, none of it from its environment or its command line. */
export interface HarnessFacts {
  /** `app.isPackaged`. */
  readonly packaged: boolean;
  readonly platform: NodeJS.Platform;
  /** The bundle id in the build's own `Info.plist`, when there is one to read. */
  readonly bundleId: string | undefined;
}

/** Whether this build reads the three: a development run, the test build, and the Linux and Windows builds. */
export function readsHarnessVariables(facts: HarnessFacts): boolean {
  if (!facts.packaged) return true;
  if (facts.platform !== "darwin") return true;
  return facts.bundleId === TEST_BUNDLE_ID;
}

/**
 * Take the three out of `env` in a build that does not read them. Answers the
 * names that were set, for the debug log; their values are not kept.
 */
export function dropHarnessVariables(env: Record<string, string | undefined>, facts: HarnessFacts): string[] {
  if (readsHarnessVariables(facts)) return [];
  const dropped: string[] = [];
  for (const name of HARNESS_VARIABLES) {
    if (!(name in env)) continue;
    dropped.push(name);
    delete env[name];
  }
  return dropped;
}
