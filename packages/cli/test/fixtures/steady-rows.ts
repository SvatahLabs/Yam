import type { AccessOsRow } from "../../src/commands/surface-doctor.js";

/** A row as the comparison sees it: what Access and the doctor must agree on (PA-12, CA-U06). */
export type ComparedRow = readonly unknown[];

/** In place of a state that changed while it was read. */
const CHANGED = "changed while it was read";

/**
 * The broker's rows and the doctor's, as `access-os.test.ts` compares them
 * (W5-32). Some of what they read is live: Typing (`display/secure-input`) is
 * denied while any application's password field holds Secure Event Input, and
 * a person may grant a permission while the test runs. Two programs' reads
 * taken at different moments may then differ with nothing wrong. So the
 * doctor reads before the broker and again after it, and a row whose state
 * those two reads disagree on changed while it was read: its state is not
 * compared. Its permission, holder, ask and place are, and every other row
 * whole. Two doctor reads that name different rows hold nothing to compare
 * against, and are refused.
 */
export function comparedRows(before: readonly AccessOsRow[], broker: readonly AccessOsRow[], after: readonly AccessOsRow[]): { broker: ComparedRow[]; doctor: ComparedRow[] } {
  const named = (rows: readonly AccessOsRow[]) => rows.map((one) => one.check).join(", ");
  if (named(before) !== named(after)) throw new Error(`The doctor's two reads named different rows: ${named(before)}; then ${named(after)}.`);
  const first = new Map(before.map((one) => [one.check, one.state]));
  const changed = new Set(after.filter((one) => first.get(one.check) !== one.state).map((one) => one.check));
  const shape = (row: AccessOsRow): ComparedRow => [row.check, row.permission, changed.has(row.check) ? CHANGED : row.state, row.holder?.program, row.holder?.isYam, row.canRequest];
  return { broker: broker.map(shape), doctor: after.map(shape) };
}
