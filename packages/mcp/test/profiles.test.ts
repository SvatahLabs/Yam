/**
 * Tools by profile (computer-control design §14.2, §14.3; CA-K06): a client
 * lists only what its server's profile includes. `--profile` only labelled the
 * client record before; every server listed every tool it had.
 *
 * Read by an unmodified MCP SDK client — the workspace's
 * `@modelcontextprotocol/sdk` with its own transports, and nothing of Yam's —
 * over stdio (the built `yam-mcp` binary) and over Streamable HTTP.
 *
 * Shown failing (CA-K06 in the wave's progress record): with
 * `registerComputerTools` called whatever the profile, "lists no computer
 * tool without the computer profile" fails over both transports; with the
 * annotations swapped, "annotates every input tool destructive" fails.
 *
 * What the seventeen do on a screen is the X11 end-to-end's
 * (`x11-computer.test.ts`), which runs where there is an X server.
 */
import { afterAll, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { COMPUTER_TOOLS, SURFACE_TOOL_NAMES } from "@svatah/yam-contract";
import { startHttpMcp } from "../src/http.js";
import { profilesFrom } from "../src/server.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const io = { out: () => undefined, err: () => undefined };
const closers: Array<() => Promise<void>> = [];
afterAll(async () => {
  for (const close of closers.splice(0)) await close().catch(() => undefined);
});

async function overStdio(args: readonly string[]): Promise<Client> {
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [join(ROOT, "packages", "mcp", "dist", "bin.js"), ...args],
    cwd: ROOT,
    stderr: "ignore",
    // The SDK gives a spawned server a minimal environment: this suite's own broker state goes with it (W2-18).
    env: process.env as Record<string, string>,
  });
  const client = new Client({ name: "generic-client", version: "0" });
  await client.connect(transport);
  closers.push(() => client.close());
  return client;
}

async function overHttp(profile?: string): Promise<Client> {
  const served = await startHttpMcp({ io, ...(profile === undefined ? {} : { profile }) });
  closers.push(() => served.close());
  const client = new Client({ name: "generic-client", version: "0" });
  await client.connect(new StreamableHTTPClientTransport(new URL(served.url), { requestInit: { headers: { authorization: `Bearer ${served.token}` } } }));
  closers.push(() => client.close());
  return client;
}

const COMPUTER = COMPUTER_TOOLS.map((one) => one.name);

describe("tools by profile (design §14.2; CA-K06)", () => {
  it("reads --profile as a comma-separated list, surface always among it, and names one that is no profile", () => {
    expect(profilesFrom(undefined, false)).toEqual(["surface"]);
    expect(profilesFrom(undefined, true)).toEqual(["surface", "automation"]);
    expect(profilesFrom("computer", false)).toEqual(["surface", "computer"]);
    expect(profilesFrom("computer, automation", true)).toEqual(["surface", "computer", "automation"]);
    expect(profilesFrom("surface,screen", false)).toEqual({ unknown: "screen" });
  });

  it.each([
    ["stdio", () => overStdio([])],
    ["HTTP", () => overHttp()],
  ] as const)("lists no computer tool without the computer profile, over %s", async (_, open) => {
    const names = (await (await open()).listTools()).tools.map((one) => one.name);
    for (const tool of SURFACE_TOOL_NAMES) expect(names).toContain(tool);
    expect(names).toContain("access_status");
    expect(names).toContain("access_request");
    expect(names).not.toContain("surface_input");
    expect(names.filter((one) => one.startsWith("computer_"))).toEqual([]);
  }, 120_000);

  it.each([
    ["stdio", () => overStdio(["--profile", "computer"])],
    ["HTTP", () => overHttp("computer")],
  ] as const)("lists surface_input and the seventeen with it, over %s", async (_, open) => {
    const tools = (await (await open()).listTools()).tools;
    const names = tools.map((one) => one.name);
    expect(names).toContain("surface_input");
    expect(names.filter((one) => one.startsWith("computer_")).sort()).toEqual([...COMPUTER].sort());
    expect(COMPUTER).toHaveLength(17);
    for (const tool of tools.filter((one) => one.name.startsWith("computer_") || one.name === "surface_input")) {
      const readOnly = COMPUTER_TOOLS.find((one) => one.name === tool.name)?.readOnly === true;
      if (readOnly) {
        expect(tool.annotations, tool.name).toMatchObject({ readOnlyHint: true, destructiveHint: false });
      } else {
        expect(tool.annotations, `annotates every input tool destructive: ${tool.name}`).toMatchObject({ destructiveHint: true, openWorldHint: true, readOnlyHint: false });
      }
      expect(tool.description, tool.name).toBeTruthy();
    }
    // The three that only look.
    expect(COMPUTER_TOOLS.filter((one) => one.readOnly).map((one) => one.name).sort()).toEqual(["computer_cursor_position", "computer_screenshot", "computer_zoom"]);
  }, 120_000);

  it("tells an agent, in the descriptions, to click a window before typing into it and to look before the next click", async () => {
    const tools = (await (await overStdio(["--profile", "computer"])).listTools()).tools;
    const said = (name: string): string => tools.find((one) => one.name === name)?.description ?? "";
    expect(said("computer_type")).toMatch(/click the window first/);
    expect(said("computer_left_click")).toMatch(/look at the screenshot this returns before your next click/);
    // Never a sentence that says the guard contains the display (design §13.2).
    for (const one of tools) expect(one.description ?? "").not.toMatch(/contain|sandbox|cannot reach anything else/i);
  }, 120_000);

  it("says nowhere, in a tool's description or a parameter's, that the whole screen is not available (wave 3a's wall is gone; CA-K05)", async () => {
    for (const client of [await overStdio(["--profile", "computer"]), await overHttp("computer")]) {
      for (const tool of (await client.listTools()).tools) {
        const said = [tool.description ?? "", ...Object.values((tool.inputSchema?.properties ?? {}) as Record<string, { description?: string }>).map((one) => one.description ?? "")];
        for (const one of said) expect(one, tool.name).not.toMatch(/not available in this version/i);
      }
    }
  }, 120_000);

  /*
   * W3B-57 (reach, wave 3b's verification): computer_left_mouse_down said
   * "Press the left mouse button where the pointer is, and keep it down." Each
   * call is a batch of its own, and a batch lets go of what it pressed as it
   * ends (CC-05), so a down, a move and an up gave a click where it was pressed
   * and dropped nothing. Until the button is held across calls (W3B-07), what
   * an agent reads says what happens: a press is a click there, and a drag is
   * one call.
   */
  it("says a press is a click where the pointer is and a drag is one call, never that the button stays down (W3B-57)", async () => {
    for (const client of [await overStdio(["--profile", "computer"]), await overHttp("computer")]) {
      const tools = (await client.listTools()).tools;
      const said = (name: string): string => tools.find((one) => one.name === name)?.description ?? "";
      for (const one of tools) expect(one.description ?? "", one.name).not.toMatch(/keep it down|stays? down|button (?:is|remains) held|until (?:you call )?computer_left_mouse_up/i);
      expect(said("computer_left_mouse_down")).toMatch(/click/);
      expect(said("computer_left_mouse_down")).toMatch(/computer_left_click_drag/);
      expect(said("computer_left_mouse_up")).toMatch(/computer_left_click_drag/);
    }
    // And the page that lists them for a person.
    const page = readFileSync(join(ROOT, "docs", "mcp.md"), "utf8");
    const row = page.split("\n").find((line) => line.includes("`computer_left_mouse_down`")) ?? "";
    expect(row).not.toMatch(/one step at a time/);
    expect(row).toMatch(/computer_left_click_drag/);
  }, 120_000);

  /*
   * W3B-59 (reach, wave 3b's verification): a window manager that brings a
   * window forward on a click (openbox's click-to-focus) holds the press and
   * passes it on a moment later, to whatever window is under the point then.
   * Only computer_left_click said anything of it, and only that the click "can
   * be handed on by the desktop"; the other clicks, the drag and surface_input
   * said nothing.
   */
  it("says on every tool that clicks that the desktop may pass the click on a moment later, to the window under the point then (W3B-59)", async () => {
    const tools = (await (await overStdio(["--profile", "computer"])).listTools()).tools;
    const clicking = [...COMPUTER_TOOLS.filter((one) => one.maps === "input.click" || one.maps === "input.drag").map((one) => one.name), "surface_input"];
    expect(clicking).toHaveLength(7);
    for (const name of clicking) {
      expect(tools.find((one) => one.name === name)?.description ?? "", name).toMatch(/a moment later, to whatever window is under the point then/);
    }
  }, 120_000);

  it("refuses to start with a profile that is no profile, saying which", async () => {
    const { spawnSync } = await import("node:child_process");
    const ran = spawnSync(process.execPath, [join(ROOT, "packages", "mcp", "dist", "bin.js"), "--profile", "surface,screen"], { encoding: "utf8", env: process.env, timeout: 30_000 });
    expect(ran.status).toBe(64);
    expect(ran.stderr).toContain('"screen" is not a tool profile');
  });
});
