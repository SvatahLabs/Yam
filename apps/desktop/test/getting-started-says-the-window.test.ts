/**
 * The getting-started page for computer control quotes what Yam says as Yam
 * says it (W5-1549; the wave 5 verify, third run). Since W5-1416 (94dd4bc4)
 * the mark says "Open Yam and press Stop to stop it." where no chip is on the
 * screen, and the page said only that the mark says "Stop on the chip stops
 * it."; nor had it a row for a service that is running and has not answered
 * (W5-1415), which the foot says with Ask it again.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { STOP_ON_THE_CHIP, STOP_WITH_NO_CHIP } from "../src/main/overlay.js";
import { ASK_SERVICE_AGAIN, SERVICE_SILENT } from "../src/renderer/shell/parts.js";

/* The computer-use pages since 0.2.12: the mark's stops are on watching and stopping, the silent service on troubleshooting. */
const page = ["watch-and-stop.md", "troubleshooting.md"]
  .map((name) => readFileSync(fileURLToPath(new URL(`../../../docs/computer-use/${name}`, import.meta.url)), "utf8"))
  .join("\n")
  .replace(/\s+/g, " ");

describe("the getting-started page says what the window and the mark say (W5-1549)", () => {
  it("quotes both of the mark's stops: with the chip on the screen, and with none", () => {
    expect(page).toContain(`"${STOP_ON_THE_CHIP}"`);
    expect(page).toContain(`"${STOP_WITH_NO_CHIP}"`);
  });

  it("says what to do when the service is running and has not answered", () => {
    expect(page).toContain(`"${SERVICE_SILENT}"`);
    expect(page).toContain(`**${ASK_SERVICE_AGAIN}**`);
    expect(page).toContain("yam access status");
  });
});
