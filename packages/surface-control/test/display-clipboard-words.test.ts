/**
 * The clipboard, said one way (W5-935). One request said it two ways: its
 * asks, from the permission's words, "read what is on your clipboard" and
 * "replace what is on your clipboard"; its batch's lines, from what the batch
 * does, "paste what you last copied" and "change what is on your clipboard".
 * A person read two clipboard lines and could not tell they were one
 * permission. The batch's verb may stay its own (it pastes), but the thing is
 * named once, and the act is the permission's: "what is on your clipboard",
 * replaced.
 */
import { describe, expect, it } from "vitest";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { InputPlan } from "@svatah/yam-surface";
import { YamIdentity, batchPreview, judgeApplications } from "../src/index.js";

const yam = new YamIdentity(join(tmpdir(), "yam-display-clipboard-none"), () => []);
const GEDIT = { pid: 50, start: "t50", executable: "/usr/bin/gedit", name: "gedit" };

const plan: InputPlan = {
  display: ":0",
  applications: [GEDIT],
  events: [
    { index: 0, type: "key", keys: "ctrl+v", keyboard: 0, needs: ["clipboard.read"] },
    { index: 1, type: "key", keys: "ctrl+c", keyboard: 0, needs: ["clipboard.write"] },
  ],
};

describe("a batch's clipboard lines name the clipboard as its asks do (W5-935)", () => {
  it("says 'paste what is on your clipboard' and 'replace what is on your clipboard'", () => {
    const lines = batchPreview(plan, judgeApplications(plan, yam, [], "linux"), []);
    expect(lines).toContain("paste what is on your clipboard");
    expect(lines).toContain("replace what is on your clipboard");
    expect(lines.join("\n")).not.toMatch(/what you last copied|change what is on your clipboard/);
  });
});
