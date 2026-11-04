/**
 * W5-838 (c77's, from g4 on GNOME): a grant's scope holds an application's
 * executable and its /proc/<pid>/comm name, the executable cut to 15
 * characters (surface-control decide.ts COMM_LENGTH). Every view read "see
 * the windows of gnome-terminal-server, gnome-terminal-, gedit": a name cut
 * mid-word beside the whole one. The whole name is said once.
 */
import { describe, expect, it } from "vitest";
import { said } from "../src/screens/access-words.js";

describe("a name and that name cut to 15 characters are said once (W5-838)", () => {
  it("says the whole name only", () => {
    expect(said("screen.view", ["gnome-terminal-server", "gnome-terminal-", "gedit"]).scope).toBe("gnome-terminal-server, gedit");
    expect(said("input.pointer", ["gnome-terminal-", "gnome-terminal-server"]).scope).toBe("gnome-terminal-server");
  });
  it("keeps a 15-character name that is no other name's start, and a shorter one that is", () => {
    expect(said("screen.view", ["gnome-calculato", "gedit"]).scope).toBe("gnome-calculato, gedit");
    expect(said("screen.view", ["gedit", "gedit-helper-tool"]).scope).toBe("gedit, gedit-helper-tool");
  });
});
