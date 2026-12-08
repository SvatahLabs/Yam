/**
 * The pages a person or an agent reads carry no specification ids (release-0.2.12
 * § 6): `REQ-…`, `LLD §…`, `Draft 2.18`, `T7.6`, `W2U-53` and the like mean
 * nothing to them. Every page under `docs/` but the specification itself, and
 * the README. The generated pages drop the ids of the comments they are read
 * from as they are written (`scripts/docs.mjs`); the hand-written ones are
 * written without them.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";
import { fromRoot, REPO_ROOT } from "../src/repo.js";

const { findSpecIds, dropSpecIds } = (await import(pathToFileURL(fromRoot("scripts", "lib", "spec-ids.mjs")).href)) as {
  findSpecIds: (text: string) => string[];
  dropSpecIds: (text: string) => string;
};

const walk = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory() ? (entry.name === "spec" && dir === fromRoot("docs") ? [] : walk(join(dir, entry.name))) : entry.name.endsWith(".md") ? [join(dir, entry.name)] : [],
  );

describe("no specification ids in the user pages (release-0.2.12 § 6)", () => {
  const pages = [fromRoot("README.md"), ...walk(fromRoot("docs"))];

  it("reads the pages, or it is checking nothing", () => {
    expect(pages.length).toBeGreaterThan(100);
    expect(pages.some((one) => one.includes("/docs/spec/"))).toBe(false);
  });

  it("finds none, on any line", () => {
    const found: string[] = [];
    for (const page of pages) {
      readFileSync(page, "utf8")
        .split("\n")
        .forEach((line, index) => {
          const ids = findSpecIds(line);
          if (ids.length > 0) found.push(`${relative(REPO_ROOT, page)}:${index + 1} ${ids.join(", ")}`);
        });
    }
    expect(found).toEqual([]);
  });

  it("knows an id when it sees one, and what is not one", () => {
    for (const id of ["REQ-AGT-2", "LLD §15", "design §7.3", "Draft 2.18", "T7.6", "W2U-53", "W5-1549", "SF-20", "CA-K06", "PA-14", "YB-56", "P8-F3", "D12"]) {
      expect(findSpecIds(`see ${id} here`), id).not.toEqual([]);
    }
    for (const word of ["SHA-256", "UTF-8", "X11", "macOS 13", "2026-12-08", "Ctrl+Alt+Shift+Esc"]) {
      expect(findSpecIds(`see ${word} here`), word).toEqual([]);
    }
  });

  it("drops a parenthesis of ids, and says what a sentence leaned on", () => {
    expect(dropSpecIds("beyond its box (W3A-11): what")).toBe("beyond its box: what");
    expect(dropSpecIds("(Windows, CA-D03)")).toBe("(Windows)");
    expect(dropSpecIds("The exit codes of LLD §15.")).toBe("The exit codes of the design.");
    expect(dropSpecIds("  indented  code\nkept")).toBe("  indented  code\nkept");
  });
});
