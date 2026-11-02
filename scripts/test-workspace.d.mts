/**
 * Types for `scripts/test-workspace.mjs`, so its check can import it (W5-63).
 */

/** The packages whose tests time what they start, run after the rest and one at a time. */
export declare const TIMED_PACKAGES: readonly string[];

/** pnpm's arguments for each part, in order: the rest, then the timed packages one at a time. */
export declare function testSteps(): string[][];

/** Runs every part, the next though one failed, and answers 1 if any did. */
export declare function runSteps(steps: readonly (readonly string[])[], run: (args: readonly string[]) => number): number;
