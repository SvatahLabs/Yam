// @vitest-environment jsdom
/**
 * An agent's own Stop says the agent's name (W5-1064, the renderer's half).
 *
 * g8 (s1d on-own): Access's Stop on one agent said "Stopped p_yY8ONS77sWed."
 * in the foot: the principal's id. Main's `access:stop` takes the agent's name
 * beside its id since c108's 5b2f06f9 and says "Stopped claude-code."; the
 * window passed only the id. It now passes the name Access shows the agent by.
 */
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, waitFor } from "@testing-library/react";
import type { StopWithoutService } from "../src/renderer/stop-without-service.js";
import { access, mountShell } from "./shell-harness.js";

afterEach(cleanup);

describe("an agent's own Stop (W5-1064)", () => {
  it("passes the agent's name with its id, and the foot says the name", async () => {
    const asked: Array<Record<string, unknown>> = [];
    const main: StopWithoutService = async (body) => {
      const sent = body as Record<string, unknown>;
      asked.push(sent);
      const named = typeof sent["name"] === "string" ? sent["name"] : String(sent["agent"] ?? "every agent");
      return { ok: true, stopped: String(sent["agent"] ?? "every agent"), at: new Date().toISOString(), brokers: 1, told: 1, said: `Stopped ${named}.` };
    };
    const shell = await mountShell(access(), { stopWithoutService: main });
    fireEvent.click(shell.container.querySelector("#rail-access")!);
    await waitFor(() => expect(shell.container.querySelector('[id^="access-stop-agent"]')).not.toBeNull());
    const stop = shell.container.querySelector<HTMLButtonElement>('[id^="access-stop-agent"]')!;
    const shown = (stop.getAttribute("title") ?? stop.textContent ?? "").replace(/^Stop /, "");
    fireEvent.click(stop);
    await waitFor(() => expect(asked).toHaveLength(1));
    expect(asked[0]).toMatchObject({ agent: "p_one", name: shown });
    expect(shown).not.toBe("p_one");
    await waitFor(() => expect(shell.container.querySelector("#status-context")?.textContent ?? "").toContain(`Stopped ${shown}.`));
  });
});
