// @vitest-environment jsdom
/**
 * W5-1315 (wave 5's verification, the macOS guest at 200 %): with Yam's
 * service gone, the chip read "Yam's service stopped" beside a red button
 * labelled only "Stop", which a person reads as stopping the service that is
 * already stopped. The button stops every agent, and says so then.
 */
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { fakeService, screenById, type AccessState, type FakeResponses } from "@svatah/yam-screens";
import { AccessChip } from "../src/renderer/shell/Access.js";

afterEach(cleanup);

// Two agents connected, as the screens' own fixture has them.
const PERSON = JSON.parse(
  readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "packages", "screens", "test", "fixtures", "access-person.json"), "utf8"),
) as { status: Record<string, unknown>; agents: unknown; os: unknown };

async function chipStop(serviceGone: boolean): Promise<string> {
  const state = (await screenById("access").load(fakeService({ access: { status: PERSON.status, agents: PERSON.agents, os: PERSON.os } as FakeResponses["access"] }))) as AccessState;
  const drawn = render(<AccessChip state={state} onOpen={() => undefined} onAction={() => undefined} serviceGone={serviceGone} />);
  return (drawn.container.querySelector("#access-chip-stop")?.textContent ?? "(no stop)").replace(/\s+/g, " ").trim();
}

describe("the chip's Stop, with Yam's service gone (W5-1315)", () => {
  it("says it stops every agent, not the service", async () => {
    expect(await chipStop(true)).toBe("Stop every agent");
  });

  it("is Stop while the service runs, as before (W5-152)", async () => {
    expect(await chipStop(false)).toBe("Stop");
  });
});
