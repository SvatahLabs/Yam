// @vitest-environment jsdom
/**
 * The foot's chip says whether Yam's service is there (W5-730).
 *
 * On the macOS guest (p2d's L51-2, p2d-l51-2-service-down-5s.png) `yam serve`
 * was killed, and five seconds on the foot still said "Yam is running" in
 * green: the chip was fixed text. All the window hears of a killed service is
 * its event stream ending (W5-700). Now, when it ends, the chip says it is
 * reconnecting; when the service does not answer either, the chip says it
 * stopped and what to do; when the stream opens again, "Yam is running".
 */
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, waitFor } from "@testing-library/react";
import { access, mountShell, type Mounted } from "./shell-harness.js";

afterEach(cleanup);

const chip = (shell: Mounted): HTMLElement => shell.container.querySelector<HTMLElement>("#service-chip")!;
const said = (shell: Mounted): string => (chip(shell).textContent ?? "").replace(/\s+/g, " ").trim();

describe("the foot's chip says whether Yam's service is there (W5-730)", () => {
  it("says Yam is running while the stream is open", async () => {
    const shell = await mountShell(access());
    expect(said(shell)).toBe("Yam is running");
  });

  it("says the service stopped, and what to do, when it is killed", async () => {
    const shell = await mountShell(access());
    (shell.fake as { getProject: () => Promise<unknown> }).getProject = () => Promise.reject(new TypeError("fetch failed"));
    shell.dropStream(new TypeError("network error"));
    await waitFor(() => expect(said(shell)).toContain("Yam's service stopped"));
    expect(said(shell)).not.toContain("Yam is running");
    // One state, one remedy (W5-822): the foot offers what the app can do, as its failures do; nothing says quit.
    expect(said(shell)).not.toContain("quit and reopen");
    const again = shell.container.querySelector<HTMLButtonElement>("#service-start-again");
    expect(again?.textContent).toBe("Start Yam's service again");
    expect(chip(shell).querySelector(".sv-dot")?.className).toContain("sv-tone-fail");
    expect(chip(shell).getAttribute("title")).toContain("yam serve");
  });

  it("says it is reconnecting while the service still answers, and running once the stream is open again", async () => {
    const shell = await mountShell(access());
    shell.dropStream(new Error("The service's event stream ended."));
    await waitFor(() => expect(said(shell)).toBe("Reconnecting to Yam's service…"));
    expect(chip(shell).querySelector(".sv-dot")?.className).not.toContain("sv-tone-pass");
    shell.reopenStream();
    await waitFor(() => expect(said(shell)).toBe("Yam is running"));
  });
});
