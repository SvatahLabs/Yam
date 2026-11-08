/**
 * Agents and tools' status line says what `yam tool serve` does for a person
 * (W5-1231): "exposes them over MCP" read as jargon; the cockpit says
 * "yam tool serve offers them to agents, over MCP" (W5-1224).
 */
import { describe, expect, it } from "vitest";
import { fakeService, screenById } from "../src/index.js";

describe("Agents and tools' status line (W5-1231)", () => {
  it("says the tools are offered to agents, as the cockpit does", async () => {
    const drawn = JSON.stringify(await screenById("agents").load(fakeService({})));
    expect(drawn).toContain("`yam tool serve` offers them to agents, over MCP");
    expect(drawn).not.toContain("exposes them over MCP");
  });
});
