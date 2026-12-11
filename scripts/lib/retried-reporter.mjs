/**
 * Names every test that passed only after a retry (CI's calm mode, run 48771789770).
 *
 * On the Windows runner, Vitest retries a failed test up to twice, because a busy
 * runner made a different timed test miss its deadline on each run. A test that
 * passed on its second or third try is still a finding, so this reporter lists it
 * as a GitHub warning on the run's summary, where it is seen rather than lost.
 *
 * Vitest loads it by the path given to `--reporter`, beside its default reporter.
 */
export default class RetriedReporter {
  onFinished(files = []) {
    const retried = [];
    const walk = (task, names) => {
      const here = task.type === "suite" && task.name !== undefined && task.name !== "" ? [...names, task.name] : names;
      if (task.type === "test" && (task.result?.retryCount ?? 0) > 0 && task.result?.state === "pass") {
        retried.push({ file: task.file?.name ?? "", name: [...names, task.name].join(" > "), tries: task.result.retryCount + 1 });
      }
      for (const child of task.tasks ?? []) walk(child, here);
    };
    for (const file of files) for (const child of file.tasks ?? []) walk(child, []);
    for (const one of retried) {
      console.log(`::warning title=Passed after a retry::${one.file} > ${one.name} passed on try ${one.tries}`);
    }
  }
}
