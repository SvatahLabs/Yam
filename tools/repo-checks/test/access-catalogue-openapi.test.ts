/**
 * The OpenAPI document describes every access operation the service serves
 * (PA-11, computer-control design §14.1; CA-F09).
 *
 * The service may not import the catalogue, so its document is written by
 * hand, as it is for the surface operations (`surface-catalogue-openapi.test.ts`
 * is this check's twin). This reads the catalogue and the document together and
 * fails when an access operation the service serves is not in the document —
 * which is also what the generated clients and the SDK are made from, so an
 * operation missing here is a method missing there.
 *
 * And the event kinds, for the same reason and a sharper one: the service keeps
 * its own list of the broker's access kinds, and sends those to the app alone.
 * A kind the broker added and the service did not list would not be known as
 * an access event, and would go to every client holding the service's token.
 */
import { describe, expect, it } from "vitest";
import { ACCESS_EVENT_KINDS as SERVICE_ACCESS_KINDS, openApiDocument } from "@svatah/yam-service";
import { ACCESS_EVENT_KINDS, ACCESS_OPERATIONS } from "@svatah/yam-surface-control";

const toOpenApiPath = (path: string): string => path.replace(/:(\w+)/g, "{$1}");

/**
 * The event stream is the service's own `/events/sse`, rebroadcast; the harness's
 * answer is the broker's alone (caller "asker", never relayed by the service);
 * every other access operation is a route.
 */
const SERVED = ACCESS_OPERATIONS.filter((one) => one.service.path !== "/access/events" && (one.caller as string) !== "asker");

describe("the OpenAPI document describes every access operation (PA-11)", () => {
  const document = openApiDocument("0.1.0") as { paths: Record<string, Record<string, unknown>> };

  it("has the method and path of each", () => {
    for (const op of SERVED) {
      const path = toOpenApiPath(op.service.path);
      const verb = op.service.method.toLowerCase();
      expect(document.paths[path], `${op.name}: the document has no path ${path}`).toBeDefined();
      expect(document.paths[path]![verb], `${op.name}: the document does not serve ${verb.toUpperCase()} ${path}`).toBeDefined();
    }
  });

  it("describes nothing the catalogue does not have", () => {
    const catalogued = new Set(SERVED.map((op) => `${op.service.method.toLowerCase()} ${toOpenApiPath(op.service.path)}`));
    const documented = Object.entries(document.paths)
      .filter(([path]) => path.startsWith("/access") || path === "/decide")
      .flatMap(([path, verbs]) => Object.keys(verbs).map((verb) => `${verb} ${path}`));
    expect(documented.filter((one) => !catalogued.has(one))).toEqual([]);
  });
});

describe("the service knows every access event kind the broker sends (design §16.4)", () => {
  it("lists the same kinds, so none reaches a subscriber that is not the person", () => {
    expect([...SERVICE_ACCESS_KINDS].sort()).toEqual([...ACCESS_EVENT_KINDS].sort());
  });
});
