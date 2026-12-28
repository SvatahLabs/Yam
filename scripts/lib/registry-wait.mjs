/**
 * Waiting until the registry lists what was just published
 * (scripts/registry-wait.mjs).
 *
 * A publish is accepted before it can be installed: npm said so itself on
 * 2026-12-27, "Your package is being processed and may take a few minutes to
 * become available", and the last of 0.2.15's packages was listed about six
 * minutes after the job had published it (the same at 0.2.14). The release job's
 * two checks "from the registry" ran straight after the publish. One fell back
 * to its tarball mode, so it checked nothing on the registry; the other failed
 * with ETARGET on a release that was fine.
 */

/**
 * Ask until every package is listed, or the limit has passed.
 *
 * `listed(one)` answers whether that exact version can be seen. A package that
 * was listed is not asked about again. `say` gets one line a round while
 * something is missing. Answers `{ ok, missing, waitedMs }`.
 */
export async function waitUntilListed({ packages, listed, sleep, now = Date.now, timeoutMs, everyMs, say = () => {} }) {
  const started = now();
  let missing = [...packages];
  for (;;) {
    missing = missing.filter((one) => !listed(one));
    const waitedMs = now() - started;
    if (missing.length === 0) return { ok: true, missing: [], waitedMs };
    if (waitedMs >= timeoutMs) return { ok: false, missing, waitedMs };
    const first = missing[0];
    say(
      `${missing.length} of ${packages.length} not listed yet after ${Math.round(waitedMs / 1000)} s ` +
        `(${first.name}@${first.version}${missing.length > 1 ? ", …" : ""}); asking again in ${Math.round(everyMs / 1000)} s.`,
    );
    await sleep(everyMs);
  }
}
