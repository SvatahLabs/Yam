/**
 * The Agent guide (docs/agents/guide.md; release-0.2.12 § 4) is written by
 * hand for an agent, and checked against the code the way the generated
 * reference is: it names every `next` kind, every reason a permission was
 * refused and every error code the contract has; its profile tables list
 * exactly the tools the built server offers for each profile; and the
 * server's instructions point at it.
 */
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";
import { fromRoot, REPO_ROOT } from "../src/repo.js";

const contract = (await import(pathToFileURL(fromRoot("packages", "contract", "dist", "index.js")).href)) as {
  NEXT_KINDS: readonly string[];
  PERMISSION_REFUSAL_KINDS: readonly string[];
  ERROR_CODES: readonly string[];
  PERMISSION_NAMES: readonly string[];
};
type Tool = { name: string };
const { mcpToolsByProfile } = (await import(pathToFileURL(fromRoot("scripts", "lib", "mcp-tools.mjs")).href)) as {
  mcpToolsByProfile: (root: string) => Promise<{ instructions: string; profiles: Record<"surface" | "computer" | "automation", Tool[]> }>;
};

const guide = readFileSync(fromRoot("docs", "agents", "guide.md"), "utf8");
const served = await mcpToolsByProfile(REPO_ROOT);

/** The tools a profile's table lists: its section, from its heading to the next. */
function listed(profile: string): string[] {
  const start = guide.indexOf(`### The \`${profile}\` profile`);
  expect(start, `the guide has no section for the ${profile} profile`).toBeGreaterThan(-1);
  const end = guide.indexOf("\n#", start + 1);
  const section = guide.slice(start, end === -1 ? undefined : end);
  return [...section.matchAll(/^\| `([a-z_]+)` \|/gm)].map((one) => one[1]!);
}

describe("the Agent guide says what the code does (release-0.2.12 § 4)", () => {
  it("names every next kind, as a code span", () => {
    expect(contract.NEXT_KINDS.length).toBeGreaterThan(3);
    for (const kind of contract.NEXT_KINDS) expect(guide, kind).toContain(`| \`${kind}\` |`);
  });

  it("names every reason a permission is refused", () => {
    for (const kind of contract.PERMISSION_REFUSAL_KINDS) expect(guide, kind).toContain(`| \`${kind}\` |`);
  });

  it("names every error code, with what to do", () => {
    expect(contract.ERROR_CODES).toContain("ACCESS_STOPPED");
    for (const code of contract.ERROR_CODES) expect(guide, code).toContain(`| \`${code}\` |`);
  });

  it("names every permission an ask can carry", () => {
    for (const permission of contract.PERMISSION_NAMES) expect(guide, permission).toContain(`\`${permission}\``);
  });

  for (const profile of ["surface", "computer", "automation"] as const) {
    it(`lists exactly the ${profile} profile's tools`, () => {
      expect(listed(profile).sort()).toEqual(served.profiles[profile].map((one) => one.name).sort());
    });
  }

  it("is named in the server's instructions", () => {
    expect(served.instructions).toContain("https://github.com/SvatahLabs/Yam/blob/main/docs/agents/guide.md");
    // The instructions' own protocol is the guide's: ask once with a handover, follow next.
    for (const words of ["access_request", "handover: true", "do-not-retry", "tell-person"]) {
      expect(served.instructions).toContain(words);
      expect(guide).toContain(words);
    }
  });
});
