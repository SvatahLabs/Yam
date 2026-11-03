/**
 * `yam access watch --json` is a person's view, and its help says so (W5-231).
 *
 * The flag was "a script's view" in the code and "one JSON document on stdout,
 * nothing else" in the help, but no script could read it: with its output in
 * a file the watch refuses ("its input and output are not a terminal"), and
 * in a terminal a script opened, the broker does not take it for a person.
 * Those refusals stay: a watch is a person view, and while one is open an
 * agent's request waits for a person instead of being refused at once — a
 * script holding it would make agents wait for nobody, and read what they
 * would type. So the help says what the flag is: the events as JSON lines, in
 * the person's own terminal, where the keys still answer; and where a script
 * reads what happened instead.
 */
import { describe, expect, it } from "vitest";
import { helpFor } from "../src/help.js";

describe("yam access watch --json is a person's view (W5-231)", () => {
  const said = helpFor(["access", "watch"]) ?? "";
  it("says it runs only in a person's own terminal, and where a script reads instead", () => {
    expect(said).toContain("It runs only in a terminal of your own: a script, or a terminal a script opened, is refused.");
    expect(said).toContain("A script reads its own calls' answers, and yam access status --json, instead.");
  });

  it("says --json is each event as a JSON line, with the keys still answering", () => {
    expect(said).toMatch(/--json\s+each event as one JSON line on stdout, in place of the words; the keys still answer/);
    expect(said).not.toContain("one JSON document on stdout, nothing else");
  });
});
