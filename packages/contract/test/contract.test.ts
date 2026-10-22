/**
 * The contract, which three installables agree on (PK-07).
 *
 * `@svatah/yam`, `@svatah/yam-mcp` and the application that stages the first all
 * reach one broker, and each checks the broker's fingerprint before it will talk
 * to it. That check is only worth having if the fingerprint is a property of the
 * *shape* — so that two builds at different versions interoperate while the
 * contract has not moved, and refuse each other the moment it has.
 */
import { describe, expect, it } from "vitest";
import { OPERATIONS, SURFACE_TOOL_NAMES, SURFACE_CLI_SUBCOMMANDS, catalogueFingerprint } from "../src/index.js";

describe("the fingerprint", () => {
  it("is the same every time it is asked", () => {
    expect(catalogueFingerprint()).toBe(catalogueFingerprint());
    expect(catalogueFingerprint()).toMatch(/^[0-9a-f]{16}$/);
  });

  /*
   * The property the whole three-installable story rests on: a version bump
   * that does not change an operation, a flag, a tool name or a path must not
   * change the fingerprint, or every patch release would orphan every session
   * on the machine.
   */
  it("is derived from the shape, and names nothing else", () => {
    const source = catalogueFingerprint.toString();
    for (const forbidden of ["version", "process.env", "Date", "random"]) {
      expect(source, `the fingerprint reads ${forbidden}`).not.toContain(forbidden);
    }
  });
});

describe("every operation is reachable on all three surfaces", () => {
  it("gives each one a CLI subcommand, an MCP tool and a service path", () => {
    const missing: string[] = [];
    for (const op of OPERATIONS) {
      if (!op.cli?.subcommand) missing.push(`${op.name}: no CLI subcommand`);
      if (!op.mcp?.toolName) missing.push(`${op.name}: no MCP tool`);
      if (!op.service?.path || !op.service?.method) missing.push(`${op.name}: no service route`);
    }
    expect(missing, missing.join("\n")).toEqual([]);
  });

  it("gives no two operations the same name on any surface", () => {
    for (const [what, names] of [
      ["operation", OPERATIONS.map((o) => o.name)],
      ["MCP tool", SURFACE_TOOL_NAMES],
      ["CLI subcommand", SURFACE_CLI_SUBCOMMANDS],
    ] as const) {
      expect(new Set(names).size, `two operations share a ${what}`).toBe(names.length);
    }
  });

  /*
   * The contract must not depend on anything that drives a surface. A package
   * describing the contract *and* opening a browser would not be a contract, and
   * it is what made `@svatah/yam-mcp` impossible to build small.
   */
  it("depends on nothing that drives anything", async () => {
    const { readFileSync } = await import("node:fs");
    const manifest = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as {
      dependencies?: Record<string, string>;
    };
    const deps = Object.keys(manifest.dependencies ?? {});
    for (const driver of ["playwright", "webdriverio", "undici", "@modelcontextprotocol/sdk"]) {
      expect(deps, `the contract depends on ${driver}`).not.toContain(driver);
    }
    expect(deps.sort()).toEqual(["@svatah/yam-schema", "zod"]);
  });
});

/*
 * Computer control's part of the contract (CA-K01, design §10–§14): a fourth
 * connect target, the `input` operation in the `computer` profile only, the
 * frame-carrying screenshot, and the seventeen `computer_*` tools as data.
 */
describe("the display surface in the contract (CA-K01)", () => {
  it("changes the fingerprint: a broker of the pre-3a head is not one this build talks to", () => {
    // `computer-experiment` at 46cf8a8, measured from its build (progress/wave-3a.md).
    expect(catalogueFingerprint()).not.toBe("d605fef0b326f860");
  });

  it("names a display as one of four targets, never two at once", async () => {
    const { connectInputSchema } = await import("../src/index.js");
    expect(connectInputSchema.safeParse({ display: "primary" }).success).toBe(true);
    for (const two of [{ display: "primary", url: "https://example.com/" }, { display: "primary", app: "TextEdit" }, { display: "primary", attach: "http://127.0.0.1:9222" }]) {
      expect(connectInputSchema.safeParse(two).success, JSON.stringify(two)).toBe(false);
    }
  });

  it("puts `input` and the P1 operations in the computer profile, so no agent of the surface profile lists them (CA-K06, CA-D06)", async () => {
    const { operationByName, operationsInProfile } = await import("../src/index.js");
    const input = operationByName("input");
    expect(input?.mcp.toolName).toBe("surface_input");
    expect(input?.mcp.profile).toBe("computer");
    expect(input?.mutation).toBe(true);
    expect(operationsInProfile("computer").map((op) => op.name)).toEqual(["input", "clipboard", "window", "point"]);
    for (const tool of ["surface_input", "surface_clipboard", "surface_window", "surface_point"]) expect(SURFACE_TOOL_NAMES).not.toContain(tool);
  });

  it("takes a batch of one to fifty events, whole coordinates only", async () => {
    const { inputInputSchema } = await import("../src/index.js");
    const click = { type: "click", at: { x: 10, y: 20 } };
    expect(inputInputSchema.safeParse({ session: "s", events: [click] }).success).toBe(true);
    expect(inputInputSchema.safeParse({ session: "s", events: [] }).success).toBe(false);
    expect(inputInputSchema.safeParse({ session: "s", events: Array(51).fill(click) }).success).toBe(false);
    for (const at of [{ x: -1, y: 0 }, { x: 1.5, y: 0 }, { x: Number.NaN, y: 0 }, { x: Number.POSITIVE_INFINITY, y: 0 }, { x: 1e12, y: 0 }, { x: "1", y: 0 }]) {
      expect(inputInputSchema.safeParse({ session: "s", events: [{ type: "click", at }] }).success, JSON.stringify(at)).toBe(false);
    }
    expect(inputInputSchema.safeParse({ session: "s", events: [{ type: "hold", keys: "shift", durationMs: 10_001 }] }).success).toBe(false);
    expect(inputInputSchema.safeParse({ session: "s", events: [{ type: "wait", durationMs: 10_000 }] }).success).toBe(true);
  });

  it("lists the seventeen computer tools as data, each mapping onto screenshot or input", async () => {
    const { COMPUTER_TOOLS } = await import("../src/index.js");
    expect(COMPUTER_TOOLS).toHaveLength(17);
    expect(new Set(COMPUTER_TOOLS.map((tool) => tool.name)).size).toBe(17);
    for (const tool of COMPUTER_TOOLS) {
      expect(tool.name).toMatch(/^computer_[a-z_]+$/);
      expect(tool.maps).toMatch(/^(screenshot|cursor|input\.(click|drag|move|down|up|scroll|type|key|hold|wait))$/);
      expect(tool.readOnly).toBe(tool.maps === "screenshot" || tool.maps === "cursor");
    }
  });
});
