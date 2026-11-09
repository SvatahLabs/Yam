/**
 * Every operation names the permissions it needs (PA-03, computer-control
 * CA-F02).
 *
 * The decision point can only decide what it is asked. Three ways an
 * operation could escape it, each a rule here:
 *
 * 1. A surface operation that mutates, or reaches a session, and names no
 *    permission — so the broker has nothing to check it against.
 * 2. An access operation that does not say who may call it — so a
 *    person-only operation could be reachable by an agent by default.
 * 3. A service route or an MCP tool that runs a project's code, changes it,
 *    or starts a program, outside the broker, and is not in
 *    `DECIDED_ELSEWHERE` — so it never asks `POST /decide` (T15). The routes
 *    and tools are read from their sources, so a new one cannot be added
 *    without either listing it or failing this.
 *
 * Every rule is shown to bite against a string written to break it.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import {
  ACCESS_OPERATIONS,
  DECIDED_ELSEWHERE,
  OPERATIONS,
  PERMISSIONS,
  type AccessOperationDescriptor,
  type OperationDescriptor,
} from "@svatah/yam-surface-control";
import { fromRoot } from "../src/repo.js";

type Surface = Pick<OperationDescriptor, "name" | "mutation" | "requiresSession" | "permissions">;

/** Rule 1: what mutates or reaches a session names at least one permission. */
function withoutPermission(ops: readonly Surface[]): string[] {
  return ops.filter((op) => (op.mutation || op.requiresSession) && op.permissions.length === 0).map((op) => op.name);
}

/** Rule 2: every access operation says who may call it. */
function withoutCaller(ops: ReadonlyArray<Partial<AccessOperationDescriptor> & { name: string }>): string[] {
  // "asker": the harness's answer to a request its own held call raised (D5, 2026-11-09).
  const callers = new Set(["person", "person-or-self", "self", "anyone", "asker"]);
  return ops.filter((op) => op.caller === undefined || !callers.has(op.caller)).map((op) => op.name);
}

/**
 * The service's mutating routes, as `METHOD /path`, read from its source.
 *
 * Anchored to a statement at the start of a line rather than read through
 * `code()`: a route path such as `"/flows/*"` opens what a comment stripper
 * takes for a block comment, and the first draft of this check silently lost
 * two routes to it.
 */
function mutatingRoutes(source: string): string[] {
  const found: string[] = [];
  const pattern = /^\s*fastify\.(post|put|patch|delete)\s*(?:<[\s\S]*?>)?\(\s*"([^"]+)"/gm;
  for (const match of source.matchAll(pattern)) {
    found.push(`${match[1]!.toUpperCase()} ${match[2]!}`);
  }
  return found;
}

/** The MCP server's project tools (`yam_*`), read from its source. */
function projectTools(source: string): string[] {
  return [...source.matchAll(/^\s*server\.registerTool\(\s*"(yam_[a-z_]+)"/gm)].map((match) => match[1]!);
}

const listed = new Set(DECIDED_ELSEWHERE.map((one) => one.operation));
const undecided = (operations: readonly string[]): string[] => operations.filter((one) => !listed.has(one));

const SERVICE = readFileSync(fromRoot("packages", "service", "src", "server.ts"), "utf8");
const MCP = readFileSync(fromRoot("packages", "mcp", "src", "server.ts"), "utf8");

describe("every operation names its permissions (PA-03)", () => {
  it("every surface operation that mutates or reaches a session names one", () => {
    expect(withoutPermission(OPERATIONS)).toEqual([]);
  });

  it("every permission an operation names is in the catalogue", () => {
    const known = new Set<string>(PERMISSIONS.map((one) => one.name));
    const unknown = OPERATIONS.flatMap((op) => op.permissions.filter((one) => !known.has(one)));
    expect(unknown).toEqual([]);
  });

  it("every access operation says who may call it", () => {
    expect(withoutCaller(ACCESS_OPERATIONS)).toEqual([]);
  });

  it("no person-only access operation is an MCP tool", () => {
    const listedToAgents = ACCESS_OPERATIONS.filter((op) => op.caller === "person" && op.mcp !== undefined);
    expect(listedToAgents.map((op) => op.name)).toEqual([]);
  });

  it("every mutating service route outside the broker asks the decision point", () => {
    const routes = mutatingRoutes(SERVICE);
    expect(routes.length).toBeGreaterThan(10);
    expect(undecided(routes)).toEqual([]);
  });

  it("every project tool of the MCP server asks the decision point", () => {
    const tools = projectTools(MCP);
    expect(tools).toContain("yam_run");
    expect(undecided(tools)).toEqual([]);
  });

  it("names nothing that no longer exists", () => {
    const real = new Set([...mutatingRoutes(SERVICE), ...projectTools(MCP)]);
    expect(DECIDED_ELSEWHERE.map((one) => one.operation).filter((one) => !real.has(one))).toEqual([]);
  });
});

describe("the rules bite (PA-03)", () => {
  it("catches a mutating operation and a session read that name no permission", () => {
    expect(
      withoutPermission([
        { name: "wipe", mutation: true, requiresSession: false, permissions: [] },
        { name: "peek", mutation: false, requiresSession: true, permissions: [] },
        { name: "targets", mutation: false, requiresSession: false, permissions: [] },
      ]),
    ).toEqual(["wipe", "peek"]);
  });

  it("catches an access operation with no caller", () => {
    expect(withoutCaller([{ name: "grant" }, { name: "stop", caller: "anyone" }])).toEqual(["grant"]);
  });

  it("catches a new route and a new tool nobody listed", () => {
    const routes = mutatingRoutes(`fastify.post<{ Body: unknown }>(\n    "/flows/delete-all",\n    async () => ({}));`);
    expect(routes).toEqual(["POST /flows/delete-all"]);
    expect(undecided(routes)).toEqual(["POST /flows/delete-all"]);
    expect(undecided(projectTools(`server.registerTool(\n  "yam_wipe",\n  {},`))).toEqual(["yam_wipe"]);
  });

  it("reads the route, not a comment about one, and survives a path that looks like a comment", () => {
    expect(mutatingRoutes(`// fastify.post("/old", …) used to be here\n * fastify.post("/older")\nconst x = 1;`)).toEqual([]);
    expect(mutatingRoutes(`  fastify.put("/flows/*", h);\n  fastify.post("/compile", h);`)).toEqual(["PUT /flows/*", "POST /compile"]);
  });
});
