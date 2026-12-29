/**
 * What npm's own debug log says about the identity a publish used
 * (scripts/publish.mjs).
 *
 * npm answers a publish it does not accept with a bare E404, "could not be found
 * or you do not have permission", whether the package is missing, the token is
 * wrong, or the registry refused the workflow's OIDC identity. Which of them it
 * was is in npm's debug log on the machine that ran it, at the `verbose` and
 * `silly` levels that the run's page never shows. On 2026-12-27 the 0.2.15
 * publish was refused for two packages and that log was gone with the runner.
 *
 * Only two kinds of line are taken: the ones npm's identity code writes (the
 * prefix `oidc`), and the requests the registry answered with an error. Neither
 * carries a credential: npm writes the registry's message and the address, not
 * the token. Nothing else in the log is repeated.
 */

/** A line of npm's debug log: its number, its level, the rest. */
const LINE = /^\d+ (\w+) (.*)$/;
/** No single line is repeated longer than this. */
const LONGEST = 400;

/**
 * The lines of an npm debug log about the identity it published with, and the
 * requests the registry refused, in the log's order, each without its number.
 */
export function identityLines(log) {
  const kept = [];
  for (const raw of log.split(/\r?\n/)) {
    const found = LINE.exec(raw);
    if (found === null) continue;
    const [, level, rest] = found;
    const aboutIdentity = /^oidc\b/.test(rest);
    const refused = level === "http" && /^fetch (PUT|POST) [45]\d\d /.test(rest);
    if (aboutIdentity || refused) kept.push(`${level} ${rest}`.slice(0, LONGEST));
  }
  return kept;
}

/**
 * The newest debug log among the names in npm's log directory. npm names each
 * with the time it began (`2026-12-27T18_31_49_766Z-debug-0.log`), so the last
 * in order of name is the last one written.
 */
export function newestDebugLog(names) {
  return names.filter((name) => /-debug-\d+\.log$/.test(name)).sort().at(-1);
}
