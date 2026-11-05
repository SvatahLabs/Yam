// @vitest-environment jsdom
/**
 * With Yam's service gone, the red "did not load" panel's "Start Yam's
 * service again" starts the service, as the foot's button of the same name
 * does (W5-1065, the app's half).
 *
 * c109 (473cec43) gave the panel's button the foot's name; its act was still
 * the screen loaded again, which fails while the service is gone: one name,
 * two acts, on one screen (g8 s1a st-chord).
 */
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, waitFor } from "@testing-library/react";
import { access, mountShell } from "./shell-harness.js";

afterEach(cleanup);

describe("the red panel's Start Yam's service again (W5-1065)", () => {
  it("starts the service, as the foot's does", async () => {
    const opened: string[] = [];
    const shell = await mountShell(access(), { onOpenProject: (directory) => void opened.push(directory) });
    const fake = shell.fake as unknown as Record<string, unknown>;
    for (const key of Object.keys(fake)) if (/^get[A-Z]/.test(key) && typeof fake[key] === "function") fake[key] = () => Promise.reject(new TypeError("fetch failed"));
    shell.dropStream(new TypeError("network error"));
    await waitFor(() => expect(shell.container.querySelector("#service-chip")?.textContent ?? "").toContain("Yam's service stopped"));
    fireEvent.click(shell.container.querySelector("#rail-access")!);
    const again = await waitFor(() => {
      const button = shell.container.querySelector<HTMLButtonElement>("#screen-error-fix");
      expect(button?.textContent).toBe("Start Yam's service again");
      return button!;
    });
    fireEvent.click(again);
    await waitFor(() => expect(opened).toEqual(["/tmp/yam-shell-harness"]));
  });
});
