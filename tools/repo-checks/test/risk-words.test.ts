/**
 * The risk lines a request carries, read apart by every view (W3B-54).
 *
 * The broker writes an application's risk as a line of the request
 * (packages/surface-control/src/display-access.ts, `RISK`), and the screens
 * take those lines out of "It would" by their endings
 * (packages/screens/src/screens/access.ts, `RISK_ENDINGS`), to draw them once
 * as a warning. A risk added or reworded on one side only would be drawn as
 * something the agent would do, and twice. The two packages share no
 * dependency, so the two sources are read here as text.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const root = join(import.meta.dirname, "..", "..", "..");
const read = (path: string): string => readFileSync(join(root, path), "utf8");

/** The text from `start` to the first `end` after it. */
function block(source: string, start: string, end: string): string {
  const at = source.indexOf(start);
  if (at < 0) throw new Error(`not found: ${start}`);
  return source.slice(at + start.length, source.indexOf(end, at));
}
/** A record's values, one entry to a line (`key: "value",`). */
const values = (text: string): string[] => [...text.matchAll(/^\s*(?:"[^"]+"|\w+):\s*"([^"]+)",?$/gm)].map((one) => one[1]!);
/** An array's strings, one to a line. */
const items = (text: string): string[] => [...text.matchAll(/^\s*"([^"]+)",?$/gm)].map((one) => one[1]!);

describe("the broker's risk lines and the screens' endings", () => {
  it("are the same words", () => {
    const broker = read("packages/surface-control/src/display-access.ts");
    const risks = values(block(broker, "const RISK: Readonly<Record<string, string>> = {", "};"));
    const fallback = /RISK\[app\.sensitive\] \?\? "([^"]+)"/.exec(broker)?.[1];
    const endings = items(block(read("packages/screens/src/screens/access.ts"), "const RISK_ENDINGS = [", "] as const"));
    expect(fallback).toBeDefined();
    expect(risks.length).toBeGreaterThan(5);
    expect(new Set(endings)).toEqual(new Set([...risks, fallback!].map((one) => `${one}.`)));
  });
});
