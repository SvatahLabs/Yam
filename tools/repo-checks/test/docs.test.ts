/**
 * T13.5 — the documentation set (Draft 2.18).
 *
 * Three properties: every relative link under `docs/` resolves; every
 * published package has a generated reference page that names its exports;
 * and the generated pages are current, which `scripts/docs.mjs --check` is
 * the judge of.
 */
import { describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { fromRoot, REPO_ROOT } from "../src/repo.js";

/** The summary rule the API reference is written with (scripts/lib/doc-summary.mjs). */
const REFERENCE = (await import(pathToFileURL(fromRoot("scripts", "lib", "doc-summary.mjs")).href)) as { docSummary: (doc: string) => string };

const walk = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory() ? walk(join(dir, entry.name)) : entry.name.endsWith(".md") ? [join(dir, entry.name)] : [],
  );

describe("the documentation set (T13.5)", () => {
  const pages = walk(fromRoot("docs")).filter(
    (file) => !file.includes("/docs/spec/progress/") && !file.includes("/docs/spec/prompts/"),
  );

  it("has an index that reaches every kind of page", () => {
    const index = readFileSync(fromRoot("docs", "README.md"), "utf8");
    for (const dir of ["getting-started/", "guides/", "concepts/", "reference/generated/", "project/", "spec/"]) {
      expect(index, `docs/README.md does not link into ${dir}`).toContain(`](${dir}`);
    }
  });

  it("every relative link under docs/ resolves to a file", () => {
    const broken: string[] = [];
    for (const page of pages) {
      const text = readFileSync(page, "utf8");
      for (const match of text.matchAll(/\]\(([^)\s#]+)(#[^)]*)?\)/g)) {
        const target = match[1]!;
        if (/^[a-z]+:/.test(target)) continue; // http, mailto
        const path = resolve(dirname(page), target);
        if (!existsSync(path)) broken.push(`${relative(REPO_ROOT, page)} → ${target}`);
      }
    }
    expect(broken).toEqual([]);
  });

  it("every workspace package has a generated reference page naming its exports", () => {
    const dirs = readdirSync(fromRoot("packages")).filter((dir) =>
      existsSync(fromRoot("packages", dir, "package.json")),
    );
    for (const dir of dirs) {
      const page = fromRoot("docs", "reference", "generated", "packages", `${dir}.md`);
      expect(existsSync(page), `no generated page for packages/${dir}`).toBe(true);
      const text = readFileSync(page, "utf8");
      const manifest = JSON.parse(readFileSync(fromRoot("packages", dir, "package.json"), "utf8")) as { name: string };
      expect(text).toContain(`# \`${manifest.name}\``);
      expect(text).toContain("## Exports");
    }
  });

  it("the generated pages are current (`pnpm docs:check`)", () => {
    // The script needs the built packages; the contract builds before it tests.
    const result = execFileSync(process.execPath, [fromRoot("scripts", "docs.mjs"), "--check"], {
      cwd: REPO_ROOT,
      encoding: "utf8",
    });
    expect(result).toContain("is current");
  });
});

/*
 * W4-141: the API reference took each doc comment's first line as its
 * summary (scripts/docs.mjs), so about 191 of its rows ended mid-sentence:
 * "What a window a case opens is like, beyond its box (W3A-11): what an X".
 * A summary is the comment's first sentence, whole, across its lines; a
 * first paragraph with no sentence end is whole as it is.
 */
describe("the API reference's summaries are whole sentences (W4-141)", () => {
  const pages = readdirSync(fromRoot("docs/reference/generated/packages")).filter((one) => one.endsWith(".md"));
  const rows = pages.flatMap((page) =>
    readFileSync(fromRoot("docs/reference/generated/packages", page), "utf8")
      .split("\n")
      .filter((line) => line.startsWith("| `"))
      .map((line) => ({ page, name: /^\| `([^`]+)`/.exec(line)?.[1] ?? "", summary: line.split(/(?<!\\)\|/).at(-2)!.trim() })),
  );

  it("reads the rows, or it is checking nothing", () => {
    expect(rows.length).toBeGreaterThan(2000);
  });

  it("gives a comment's first sentence across its lines", () => {
    expect(rows.find((one) => one.page === "adapter-display.md" && one.name === "BenchWindowOptions")?.summary).toBe(
      // The comment's id, "(W3A-11)", is dropped as the page is written (release-0.2.12 § 6).
      "What a window a case opens is like, beyond its box: what an X server lets any application do, which a bench on another window system arranges as it can or refuses with `BenchCannot`.",
    );
  });

  it("ends no summary on a line's end inside a sentence", () => {
    // A summary ends as a sentence does, or as a paragraph that opens a list (":"); one that holds more than its first sentence was not cut where it ends.
    const { docSummary } = REFERENCE;
    const cut = rows.filter((one) => one.summary !== "" && (!/[.!?:]["'`)\]»]*$/.test(one.summary) || docSummary(one.summary) !== one.summary));
    expect(cut.map((one) => `${one.page} ${one.name}: ${one.summary}`)).toEqual([]);
    expect(docSummary("Register the adapter. Idempotent, because the registry refuses\na silent second.")).toBe("Register the adapter.");
    expect(docSummary("What one `snapshot()` cost, which Draft 2.8 §7.5 requires the desktop\nadapter to report.\n\nMore.")).toBe(
      "What one `snapshot()` cost, which Draft 2.8 §7.5 requires the desktop adapter to report.",
    );
    expect(docSummary("Pass e.g. a name, or i.e. none.")).toBe("Pass e.g. a name, or i.e. none.");
    expect(docSummary("No end here\nbut it is whole")).toBe("No end here but it is whole");
  });
});
