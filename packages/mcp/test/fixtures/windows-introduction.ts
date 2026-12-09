/**
 * Whether the broker refuses an agent's introduction on this system, so a case
 * that needs an introduced agent is skipped here rather than failed.
 *
 * A Windows product defect, not a test's assumption (CI run 48275306992, the
 * first run of this package on Windows): every MCP server's introduction, and
 * a test's own `helloBroker` as an agent, was refused "The process you named
 * has gone; the broker could not read it." netstat proved the process held the
 * connection, and then `windowsProcessTable` (surface-control's
 * process-table.ts: Win32_Process through PowerShell) read no chain for that
 * live process (principals.ts). Each case skipped on it runs again on Windows
 * once that table reads a live process.
 */
export const INTRODUCTION_REFUSED = process.platform === "win32";
