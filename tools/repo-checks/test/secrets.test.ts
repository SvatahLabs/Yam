/**
 * Bearer tokens are compared in constant time (PA-20, CA-F10).
 *
 * Three servers on this machine take a bearer token — the broker, the HTTP MCP
 * transport and the local service — and all three compared it with `!==`,
 * which returns at the first character that differs (the assessment's defect
 * 3). The difference is small and loopback is fast; it is also the one leak a
 * fix cannot regress without someone writing `!==` again, so the check reads
 * the source rather than timing it.
 *
 * Every rule is shown to bite, against the exact lines the code had at
 * `e5cd7c2`.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fromRoot } from "../src/repo.js";

/** The files that check a bearer token, and nothing else should. */
const SERVERS = [
  "packages/surface-control/src/server.ts",
  "packages/mcp/src/http.ts",
  "packages/service/src/server.ts",
] as const;

/** What runs, not what is written about it. */
function code(text: string): string {
  return text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
}

/**
 * A token, or the header that carries one, on either side of an equality.
 *
 * `given === undefined` is allowed — whether a token was sent at all is not a
 * secret — and so is a `typeof` test.
 */
const NAMES = String.raw`(?:\b(?:options\.)?token\b|\bgiven\b|\bauthorization\b|\bheader\b|` + "`Bearer)";
const EQUALITY = String.raw`(?:===|!==|==|!=)(?!=)`;
const NOT_A_SECRET = String.raw`(?:undefined\b|null\b|["']string["'])`;
const DIRECT = [
  new RegExp(`${NAMES}\\s*${EQUALITY}(?!\\s*${NOT_A_SECRET})`),
  new RegExp(`(?<!typeof\\s+\\w+\\s*)${EQUALITY}\\s*${NAMES}`),
];

function directComparisons(text: string): string[] {
  return code(text)
    .split("\n")
    .filter((line) => DIRECT.some((pattern) => pattern.test(line)))
    .map((line) => line.trim());
}

describe("bearer tokens are compared in constant time (PA-20)", () => {
  for (const file of SERVERS) {
    it(`${file} compares its token with timingSafeEqual`, () => {
      const text = code(readFileSync(fromRoot(file), "utf8"));
      expect(text).toMatch(/\btimingSafeEqual\(/);
      expect(directComparisons(text), "a token compared with an equality operator").toEqual([]);
    });
  }
});

describe("the rule bites (PA-20)", () => {
  it("catches each comparison the three servers made at e5cd7c2", () => {
    expect(directComparisons("      if (request.headers.authorization !== `Bearer ${options.token}`) {")).toHaveLength(1);
    expect(directComparisons("      if (given !== token) {")).toHaveLength(1);
    expect(directComparisons("    if (given !== token) {")).toHaveLength(1);
    expect(directComparisons("if (token === presented) {")).toHaveLength(1);
  });

  it("allows asking whether a token was sent at all", () => {
    expect(directComparisons("  if (given === undefined) return false;")).toEqual([]);
    expect(directComparisons('  const given = typeof fallback === "string" ? fallback : undefined;')).toEqual([]);
  });
});
