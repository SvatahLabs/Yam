/**
 * Types for `scripts/lib/retried-reporter.mjs`, so its check can import it.
 */

/** A Vitest reporter that names, as a GitHub warning, each test that passed only after a retry. */
export default class RetriedReporter {
  onFinished(files?: ReadonlyArray<unknown>): void;
}

/** Where in the test file an error was thrown, as ` (line N)`, or nothing. */
export function whereInFile(error: unknown, file?: string): string;

/** The failed tries' errors in one line, each with its line in the test file, short enough for a warning's summary. */
export function whyItFailed(errors?: ReadonlyArray<unknown>, file?: string): string;
