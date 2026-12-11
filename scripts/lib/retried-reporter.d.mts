/**
 * Types for `scripts/lib/retried-reporter.mjs`, so its check can import it.
 */

/** A Vitest reporter that names, as a GitHub warning, each test that passed only after a retry. */
export default class RetriedReporter {
  onFinished(files?: ReadonlyArray<unknown>): void;
}
