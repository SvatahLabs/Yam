/**
 * Names every test that passed only after a retry (CI's calm mode, run 48771789770).
 *
 * On the Windows runner, Vitest retries a failed test up to twice, because a busy
 * runner made a different timed test miss its deadline on each run. A test that
 * passed on its second or third try is still a finding, so this reporter lists it
 * as a GitHub warning on the run's summary, where it is seen rather than lost.
 *
 * Each warning also says why the failed tries failed. Vitest keeps their errors on a test
 * that passed later, and without them a retry left nothing to fix from: nine Windows
 * runs of stop-service-gone.test.ts said only "passed on try 2" (2026-12-19).
 *
 * Vitest loads it by the path given to `--reporter`, beside its default reporter.
 */

/**
 * Where in the test file an error was thrown, as ` (line N)`, or nothing. A message alone
 * did not say which of three alike expectations failed (surface-transport, run 50451627697).
 */
export function whereInFile(error, file = "") {
  const name = file.split(/[\\/]/).pop() ?? "";
  if (name === "") return "";
  const parsed = (error?.stacks ?? []).find((frame) => String(frame?.file ?? "").replace(/\\/g, "/").endsWith(`/${name}`));
  if (parsed !== undefined && typeof parsed.line === "number") return ` (line ${String(parsed.line)})`;
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = new RegExp(`${escaped}:(\\d+):\\d+`).exec(String(error?.stack ?? ""));
  return match === null ? "" : ` (line ${match[1]})`;
}

/** The failed tries' errors in one line, short enough for a warning's summary. */
export function whyItFailed(errors = [], file = "") {
  const said = errors.map((error) => `${String(error?.message ?? error).replace(/\s+/g, " ").trim()}${whereInFile(error, file)}`).filter((one) => one !== "");
  const line = [...new Set(said)].join(" | ");
  return line.length > 400 ? `${line.slice(0, 399)}…` : line;
}
export default class RetriedReporter {
  onFinished(files = []) {
    const retried = [];
    const walk = (task, names) => {
      const here = task.type === "suite" && task.name !== undefined && task.name !== "" ? [...names, task.name] : names;
      if (task.type === "test" && (task.result?.retryCount ?? 0) > 0 && task.result?.state === "pass") {
        retried.push({ file: task.file?.name ?? "", name: [...names, task.name].join(" > "), tries: task.result.retryCount + 1, why: whyItFailed(task.result.errors, task.file?.name ?? "") });
      }
      for (const child of task.tasks ?? []) walk(child, here);
    };
    for (const file of files) for (const child of file.tasks ?? []) walk(child, []);
    for (const one of retried) {
      console.log(`::warning title=Passed after a retry::${one.file} > ${one.name} passed on try ${one.tries}${one.why === "" ? "" : `; before that: ${one.why}`}`);
    }
  }
}
