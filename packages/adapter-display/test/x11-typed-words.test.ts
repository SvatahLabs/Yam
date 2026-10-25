/**
 * What the X11 helper says of the characters a text typed before a refusal
 * (W4-139): its `judge`, `check_keys` and `check_claimed_keys` run here in
 * python3, as they are in the program, under stand-ins for what they ask of
 * the X server. A refusal at a text's first character typed none, and said
 * "Typed 0 characters first.", as the macOS helper did before W4-121.
 */
import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { findPython } from "../src/drivers/x11.js";
import { X11_HELPER } from "../src/drivers/x11-helper.js";

/** One top-level definition of the helper, as it is in the program: from its first line to the next top-level one. */
function definition(head: string): string {
  const from = X11_HELPER.indexOf(`\n${head}`);
  if (from < 0) throw new Error(`the helper has no ${head}`);
  const rest = X11_HELPER.slice(from + 1);
  const end = /\n(?=[A-Za-z_#@])/.exec(rest.slice(1));
  return end === null ? rest : rest.slice(0, end.index + 1);
}

/** What the three say for each count typed: no window has the keyboard; the window's application is out of scope; another program claimed the key. */
const STAND_INS = `
import json, sys
covers = lambda row, matcher, rule, sensitive=None: "out-of-scope"
class Owners:
    def of(self, window): return {}
grab_held = lambda what: False
TARGET = [None]
key_target = lambda at: TARGET[0]
path_to_keys = lambda at: []
pointer_now = lambda: (0, 0, 0)
ESCAPE_KC, CHORD_MASK = 9, 0
tried = lambda path, state, key=None: True
combination = lambda state, key=None: "Ctrl+A"
mod_bit = lambda kc: 0
def said(run):
    try:
        run()
        return None
    except Refused as refused:
        return [refused.reason, refused.extra.get("typed")]
def answers(n):
    TARGET[0] = None
    none = said(lambda: check_keys({}, n))
    TARGET[0] = ([1], 1)
    return [none, said(lambda: check_keys({}, n)), said(lambda: check_claimed_keys([38], typed=n))]
print(json.dumps([answers(n) for n in json.loads(sys.argv[1])]))
`;

const python = findPython();

/** For each count, the three refusals: their words and the count the answer carries. */
function refusals(counts: readonly number[]): Array<Array<[string, number | undefined]>> {
  const body = ["class Refused(", "WHY = {", "def judge(", "def check_keys(", "def check_claimed_keys("].map(definition).join("\n") + STAND_INS;
  const run = spawnSync(python!, ["-I", "-c", body, JSON.stringify(counts)], { encoding: "utf8", env: { PATH: "/usr/bin:/bin" } });
  if (run.status !== 0) throw new Error(run.stderr);
  return JSON.parse(run.stdout) as Array<Array<[string, number | undefined]>>;
}

describe.skipIf(python === undefined)("what the X11 helper says of characters typed before a refusal (W4-139)", () => {
  it("says nothing of characters typed when the text's first character is refused", () => {
    const [first] = refusals([0]);
    expect(first).toHaveLength(3);
    for (const [reason, typed] of first!) {
      expect(reason).not.toMatch(/Typed|characters/);
      expect(typed).toBe(0);
    }
    expect(first![2]![0]).toMatch(/Nothing was sent\.$/);
  });

  it("says how many it typed when some were", () => {
    const [three] = refusals([3]);
    for (const [reason, typed] of three!) {
      expect(reason).toMatch(/ Typed 3 characters first\.$/);
      expect(typed).toBe(3);
    }
  });

  it("says one character typed as one (W4-140)", () => {
    const [one] = refusals([1]);
    for (const [reason, typed] of one!) {
      expect(reason).toMatch(/ Typed 1 character first\.$/);
      expect(typed).toBe(1);
    }
  });
});
