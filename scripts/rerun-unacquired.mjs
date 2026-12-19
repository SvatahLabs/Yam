#!/usr/bin/env node
/**
 * Re-runs the jobs of a finished workflow run that GitHub never gave a runner, and nothing else.
 *
 * GitHub's hosted macOS arm64 pool runs short at times. A job then waits about 15 minutes and is
 * cancelled with "The job was not acquired by Runner of type hosted even after multiple attempts".
 * No step of ours ran, yet the run is red and a required check is missing. On 2026-12-18 this alone
 * made three of main's four red runs red (50404936410, 50263846041, and two of the three failures of
 * 50374454421), and it blocked PR #8 twice (50331671888, 50374484248).
 *
 * The rule is narrow on purpose: a run is re-run only when every job that failed or was cancelled
 * says it was not acquired. One job that ran and failed keeps the whole run red for a person to
 * read, because a re-run there would hide a real failure, or a flaky test that has to be fixed
 * rather than retried. Jobs cancelled by `concurrency` (a newer run of the same ref) say something
 * else, so a superseded run is left alone. A run is re-run at most `MAX_ATTEMPTS - 1` times.
 *
 * Run by `.github/workflows/rerun-unacquired.yml` with GH_TOKEN, GH_REPO, RUN_ID and RUN_ATTEMPT.
 */
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

/** What GitHub writes on a job it could not place on a runner. */
export const UNACQUIRED = /was not acquired by Runner/;

/** The attempt a re-run may not go past: the first run and two re-runs. */
export const MAX_ATTEMPTS = 3;

/**
 * Whether to re-run, and why, in words for the job's log.
 * @param {{ attempt: number, jobs: { name: string, conclusion: string | null, messages: string[] }[] }} run
 * @returns {{ rerun: boolean, why: string }}
 */
export function decide(run) {
  const bad = run.jobs.filter((job) => job.conclusion === "failure" || job.conclusion === "cancelled" || job.conclusion === "timed_out");
  if (bad.length === 0) return { rerun: false, why: "no job failed or was cancelled" };
  const ran = bad.filter((job) => !job.messages.some((message) => UNACQUIRED.test(message)));
  if (ran.length > 0) {
    return { rerun: false, why: `left for a person: ${ran.map((job) => `"${job.name}" (${job.conclusion})`).join(", ")} did not fail for want of a runner` };
  }
  const names = bad.map((job) => `"${job.name}"`).join(", ");
  if (run.attempt >= MAX_ATTEMPTS) return { rerun: false, why: `attempt ${run.attempt} is the last: ${names} still got no runner` };
  return { rerun: true, why: `${names} got no runner on attempt ${run.attempt}` };
}

/** @param {string[]} args */
function gh(args) {
  return execFileSync("gh", args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
}

function main() {
  const repo = process.env["GH_REPO"];
  const runId = process.env["RUN_ID"];
  const attempt = Number(process.env["RUN_ATTEMPT"]);
  if (!repo || !runId || !Number.isInteger(attempt)) throw new Error("GH_REPO, RUN_ID and RUN_ATTEMPT are required");
  /** @type {{ id: number, name: string, conclusion: string | null }[]} */
  const jobs = JSON.parse(gh(["api", "--paginate", "--slurp", `repos/${repo}/actions/runs/${runId}/attempts/${attempt}/jobs?per_page=100`]))
    .flatMap((/** @type {{ jobs: { id: number, name: string, conclusion: string | null }[] }} */ page) => page.jobs);
  const withMessages = jobs.map((job) => {
    const failed = job.conclusion === "failure" || job.conclusion === "cancelled" || job.conclusion === "timed_out";
    /** @type {string[]} */
    const messages = failed
      ? JSON.parse(gh(["api", `repos/${repo}/check-runs/${job.id}/annotations`])).map((/** @type {{ message: string }} */ one) => one.message)
      : [];
    return { name: job.name, conclusion: job.conclusion, messages };
  });
  const verdict = decide({ attempt, jobs: withMessages });
  console.log(`run ${runId}, attempt ${attempt}: ${verdict.rerun ? "re-running the failed jobs" : "not re-running"}, because ${verdict.why}`);
  if (verdict.rerun) gh(["run", "rerun", runId, "--failed", "--repo", repo]);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
