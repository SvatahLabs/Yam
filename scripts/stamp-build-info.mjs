#!/usr/bin/env node
/**
 * Stamp what a build is into its `dist/build-info.json` (I5, D7).
 *
 *   node ../../scripts/stamp-build-info.mjs      # from a package, after its build
 *
 * Writes `{ "version": <package.json's>, "commit": <git rev-parse --short HEAD> }`,
 * with "unknown" for the commit outside git or without git. A version alone
 * cannot tell two builds of one release apart, and that is exactly the case
 * where an MCP server, a CLI and a broker disagree about the contract.
 *
 * Run after `tsup`, whose `clean` empties `dist/` first. The CLI, the MCP
 * server and the broker (`@svatah/yam-surface-control`) each run it, and each
 * reads its own: `/health` answers the broker's, so the server can say which
 * of the two is behind.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const dir = process.cwd();
const { version } = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));

let commit = "unknown";
try {
  const head = execFileSync("git", ["rev-parse", "--short", "HEAD"], { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  if (/^[0-9a-f]{4,40}$/.test(head)) commit = head;
} catch {
  // Not a checkout, or no git: "unknown" says so.
}

mkdirSync(join(dir, "dist"), { recursive: true });
writeFileSync(join(dir, "dist", "build-info.json"), `${JSON.stringify({ version: typeof version === "string" ? version : "0.0.0", commit })}\n`);
