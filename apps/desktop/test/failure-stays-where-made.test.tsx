// @vitest-environment jsdom
/**
 * A failure belongs to the screen and the moment that made it (W5-930).
 *
 * g5 on GNOME (R/g5/out/c2g/crops/g5-s2-0-access-foot.png; c2f, c2b, c2c):
 * a Connect that failed left "The address did not answer… Details" in the
 * foot after the person left Session. It showed on Flows and on Access, and
 * beside "Yam's service stopped"; at 1214x550 it was the only thing pinned at
 * Access's foot. Back on Session, Connect's own panel still says it.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, waitFor } from "@testing-library/react";
import type { FakeResponses } from "@svatah/yam-screens";
import { access, mountShell, type Mounted } from "./shell-harness.js";

afterEach(cleanup);

const HERE = dirname(fileURLToPath(import.meta.url));
const FIXTURES = JSON.parse(readFileSync(join(HERE, "..", "..", "..", "packages", "screens", "test", "fixtures", "fixtures-project.json"), "utf8")) as FakeResponses;
const REFUSED = { schemaVersion: "1.0", requestId: "req_w5_930", status: "failed", error: { code: "CONNECT_FAILED", message: "page.goto: net::ERR_CONNECTION_REFUSED at http://127.0.0.1:4998/", retryable: false } };
const text = (shell: Mounted, sel: string): string => (shell.container.querySelector(sel)?.textContent ?? "").replace(/\s+/g, " ").trim();

async function refused(): Promise<Mounted> {
  const shell = await mountShell(access(), { surface: { ...FIXTURES.surface, connect: REFUSED } as FakeResponses["surface"] });
  const url = shell.container.querySelector<HTMLInputElement>("#surfaces-url, #connect-target")!;
  fireEvent.change(url, { target: { value: "http://127.0.0.1:4998/" } });
  shell.container.querySelector<HTMLButtonElement>("#action-surface-connect")!.click();
  await waitFor(() => expect(text(shell, "#status-context")).toContain("did not answer"));
  return shell;
}

describe("a Connect's failure is said where and while it is so (W5-930)", () => {
  it("leaving Session for Flows, then Access: the foot no longer says it", async () => {
    const shell = await refused();
    shell.container.querySelector<HTMLButtonElement>("#rail-flows")!.click();
    await waitFor(() => expect(shell.container.querySelector("#action-surface-connect")).toBeNull());
    expect(text(shell, "#status-context")).not.toContain("did not answer");
    expect(shell.container.querySelector("#status-fix")).toBeNull();
    shell.container.querySelector<HTMLButtonElement>("#rail-access")!.click();
    await waitFor(() => expect(shell.container.querySelector("#rail-access")?.getAttribute("aria-current")).toBeTruthy());
    expect(text(shell, "#status-context")).not.toContain("did not answer");
  });

  it("the service stopping: the foot says that, not the Connect it made fail before", async () => {
    const shell = await refused();
    (shell.fake as { getProject: () => Promise<unknown> }).getProject = () => Promise.reject(new TypeError("fetch failed"));
    shell.dropStream(new TypeError("network error"));
    await waitFor(() => expect(text(shell, "#service-chip")).toContain("Yam's service stopped"));
    expect(text(shell, "#status-context")).not.toContain("did not answer");
  });
});
