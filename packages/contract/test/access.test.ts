/**
 * The permission catalogue and the access operations (PA-03, PA-11,
 * computer-control design §4, §14.1, CA-F02).
 *
 * Data the broker, the transports and both views have to agree on, so what is
 * checked here is the table's own consistency: every row says what a person
 * reads, nothing a person alone may do is an MCP tool, and the fingerprint
 * moves when the access list moves.
 */
import { describe, expect, it } from "vitest";
import {
  ACCESS_OPERATIONS,
  CLI_EXIT_CODES,
  ERROR_CODES,
  PERMISSIONS,
  SENSITIVE_APPLICATIONS,
  catalogueFingerprint,
  grantSchema,
  principalSchema,
  resultEnvelopeSchema,
  type AccessOperationDescriptor,
} from "../src/index.js";
import { z } from "zod";

describe("the permission catalogue (design §4)", () => {
  it("has the seventeen permissions the design names, once each", () => {
    const names = PERMISSIONS.map((one) => one.name);
    expect(names).toHaveLength(17);
    expect(new Set(names).size).toBe(17);
  });

  it("gives every permission a sentence a person reads and a risk", () => {
    for (const one of PERMISSIONS) {
      expect(one.sentence, one.name).toMatch(/^[A-Z].+\.$/);
      expect(one.sentence, `${one.name} names an internal id`).not.toMatch(/[a-z]+\.[a-z]+/);
      expect(["low", "medium", "high"]).toContain(one.risk);
    }
  });

  it("marks exactly the screen, pointer, keyboard, clipboard and window permissions as computer control", () => {
    const control = PERMISSIONS.filter((one) => one.computerControl).map((one) => one.name).sort();
    expect(control).toEqual(
      ["clipboard.read", "clipboard.write", "input.keyboard", "input.pointer", "input.system", "screen.view", "window.manage"],
    );
    // And every one of them asks by default: nothing reaches the screen unasked.
    expect(PERMISSIONS.filter((one) => one.computerControl).every((one) => one.defaultForAgents === "ask")).toBe(true);
  });

  it("puts terminals and browsers in the sensitive set", () => {
    const categories = SENSITIVE_APPLICATIONS.map((one) => one.category);
    expect(categories).toContain("terminals");
    expect(categories).toContain("browsers");
  });
});

describe("the access operations (design §14.1)", () => {
  it("are unique by name and by route, and may use PATCH", () => {
    const names = ACCESS_OPERATIONS.map((one) => one.name);
    const routes = ACCESS_OPERATIONS.map((one) => `${one.service.method} ${one.service.path}`);
    expect(new Set(names).size).toBe(names.length);
    expect(new Set(routes).size).toBe(routes.length);
    expect(routes).toContain("PATCH /access/agents/:id");
  });

  it("offer an agent two tools, both about itself, and nothing a person alone may do", () => {
    const tools = ACCESS_OPERATIONS.filter((one) => one.mcp !== undefined);
    expect(tools.map((one) => one.mcp!.toolName).sort()).toEqual(["access_request", "access_status"]);
    expect(tools.every((one) => one.caller === "self")).toBe(true);
  });

  it("let anyone stop and only a person resume", () => {
    const caller = (name: string): string | undefined => ACCESS_OPERATIONS.find((one) => one.name === name)?.caller;
    expect(caller("stop")).toBe("anyone");
    expect(caller("resume")).toBe("person");
    expect(caller("grant")).toBe("person");
    expect(caller("approve")).toBe("person");
  });

  it("are covered by the fingerprint, so a broker without them is refused", () => {
    const before = catalogueFingerprint();
    const list = ACCESS_OPERATIONS as AccessOperationDescriptor[];
    list.push({
      name: "probe",
      description: "",
      caller: "person",
      mutation: false,
      service: { method: "GET", path: "/access/probe" },
      inputSchema: z.object({}),
      outputSchema: z.object({}),
    });
    try {
      expect(catalogueFingerprint()).not.toBe(before);
    } finally {
      list.pop();
    }
    expect(catalogueFingerprint()).toBe(before);
  });
});

describe("what a refusal carries (design §7.3, §14.1)", () => {
  it("has ACCESS_STOPPED, with its own exit code after the surface ones", () => {
    expect(ERROR_CODES).toContain("ACCESS_STOPPED");
    expect(CLI_EXIT_CODES.ACCESS_STOPPED).toBe(24);
  });

  it("accepts a next step in the error, and keeps the message what it was", () => {
    const refused = resultEnvelopeSchema.parse({
      schemaVersion: "1.0",
      requestId: "r",
      status: "refused",
      error: {
        code: "PERMISSION_REQUIRED",
        message: "Program python3 is not in --allow-program.",
        retryable: true,
        next: { kind: "tell-person", sentence: "Nobody is at Yam to approve this." },
      },
    });
    expect(refused.error?.next?.kind).toBe("tell-person");
    expect(() =>
      resultEnvelopeSchema.parse({
        schemaVersion: "1.0",
        requestId: "r",
        status: "refused",
        error: { code: "X", message: "m", retryable: false, next: { kind: "try-harder" } },
      }),
    ).toThrow();
  });
});

describe("principals and grants (design §3.1, §5.1)", () => {
  it("has three kinds of principal and nothing else", () => {
    expect(principalSchema.safeParse({ id: "p_1", kind: "person", label: "You", transport: "cli" }).success).toBe(true);
    expect(principalSchema.safeParse({ id: "p_1", kind: "admin", label: "x", transport: "cli" }).success).toBe(false);
  });

  it("binds a once grant to a batch, and refuses an unknown permission", () => {
    const grant = {
      id: "g_1",
      principal: "agent:*",
      permission: "input.pointer",
      scope: ["TextEdit"],
      effect: "allow",
      lifetime: { kind: "once", batch: "sha256:abc" },
      attendance: "attended",
      origin: "approval",
      createdBy: "p_person",
      createdAt: "2026-10-05T00:00:00Z",
    };
    expect(grantSchema.safeParse(grant).success).toBe(true);
    expect(grantSchema.safeParse({ ...grant, lifetime: { kind: "once" } }).success).toBe(false);
    expect(grantSchema.safeParse({ ...grant, permission: "everything" }).success).toBe(false);
  });
});
