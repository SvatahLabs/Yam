/**
 * `yam access grants` says what a configuration's flags allow only once a
 * person has confirmed it (W3B-55, L17; D10).
 *
 * The look checker of wave 3b's verification found the list printing "allow
 * input.pointer gedit disconnect (launch)" for what the broker holds as *ask*
 * until the configuration is confirmed, and nothing of confirming it. The
 * broker now answers such a grant as `ask`, with its reason; the line says it
 * is held and how to confirm.
 */
import { describe, expect, it } from "vitest";
import { accessSentence } from "../src/commands/access.js";

const grant = (effect: string, reason?: string) => ({
  id: "g_launch_1",
  principal: "p_1",
  permission: "input.pointer",
  scope: ["gedit"],
  effect,
  lifetime: { kind: "disconnect" },
  origin: "launch",
  ...(reason === undefined ? {} : { reason }),
});

describe("the grants' lines (W3B-55, L17)", () => {
  it("says a held flag is asked about until its configuration is confirmed, and how to confirm it", () => {
    const line = accessSentence("grants", 200, { grants: [grant("ask", "its configuration is not confirmed")] });
    expect(line).not.toMatch(/\ballow input\.pointer/);
    expect(line).toMatch(/ask input\.pointer gedit/);
    expect(line).toMatch(/until a person confirms this agent's configuration/);
    expect(line).toMatch(/yam access confirm/);
  });

  it("says nothing of confirming for a flag already confirmed", () => {
    const line = accessSentence("grants", 200, { grants: [grant("allow")] });
    expect(line).toBe("g_launch_1  p_1  allow input.pointer gedit  disconnect  (launch)");
  });
});
