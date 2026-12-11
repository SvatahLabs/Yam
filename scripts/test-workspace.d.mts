/**
 * Types for `scripts/test-workspace.mjs`, so its check can import it (W5-63).
 */

/** The packages whose tests time what they start, run after the rest and one at a time. */
export declare const TIMED_PACKAGES: readonly string[];

/** The filter that leaves out the workspace's root, whose own `test` runs every package again (W5-68). */
export declare const NOT_THE_ROOT: string;

/** How many times calm mode retries a failed test. */
export declare const RETRIES: number;

/** The reporter that names a retried test, from a package's own folder. */
export declare const RETRY_REPORTER: string;

/** What calm mode adds after `--` for a package whose `test` ends in `vitest run`. */
export declare const RETRY_ARGS: readonly string[];

/** What calm mode sets for every package, for configs that read it (apps/desktop's). */
export declare const RETRY_ENV: Readonly<Record<string, string>>;

/** Whether a `test` script's last command is Vitest, so arguments after `--` reach it. */
export declare function endsInVitest(script: string | undefined): boolean;

/** The workspace's packages (not its root), by name, with their `test` scripts. */
export declare function workspacePackages(root?: string): Array<{ name: string; test: string | undefined }>;

/**
 * pnpm's arguments for each part, in order: the rest, then the timed packages one at a time;
 * in calm mode (CI's Windows runner), every package one at a time, with retries.
 */
export declare function testSteps(options?: { calm?: boolean; packages?: ReadonlyArray<{ name: string; test: string | undefined }> }): string[][];

/** Runs every part, the next though one failed, and answers 1 if any did. */
export declare function runSteps(steps: readonly (readonly string[])[], run: (args: readonly string[]) => number): number;
