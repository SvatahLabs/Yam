/**
 * A stand-in for a browser whose other processes outlive its first (W2U-22).
 *
 * Chromium is a group of processes, and more of them than the first write into
 * the profile (its network and storage services among them). Killing the first
 * leaves the others running until they notice. This has the same shape without
 * the timing: it starts one helper that adds a file to `<profile>/Default` every
 * few milliseconds until it is killed, and says the helper's pid on standard
 * error once the first file is there.
 *
 *   node profile-writer.mjs <profile>
 *
 * Both processes stop by themselves after twenty seconds, so a test that fails
 * to end them cannot leave them writing.
 */
import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const [profile, role] = process.argv.slice(2);
setTimeout(() => process.exit(0), 20_000);
if (role === "helper") {
  mkdirSync(join(profile, "Default"), { recursive: true });
  let written = 0;
  const write = () => {
    written += 1;
    writeFileSync(join(profile, "Default", `entry-${String(written)}`), "");
    if (written === 1) process.stderr.write(`writing as ${String(process.pid)}\n`);
    setTimeout(write, 5);
  };
  write();
} else {
  spawn(process.execPath, [fileURLToPath(import.meta.url), profile, "helper"], { stdio: ["ignore", "ignore", "inherit"] });
}
