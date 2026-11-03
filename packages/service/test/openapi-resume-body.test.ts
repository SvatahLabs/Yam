/**
 * The OpenAPI document says what a resume takes (W5-335).
 *
 * A resume names the stop it lifts by when it was made (W5-390, W5-392): the
 * broker lifts only that stop, and refuses one that names none while a timed
 * stop is in force. The document described the body as any object, so the
 * generated clients and the reference left `at` out.
 */
import { describe, expect, it } from "vitest";
import { openApiDocument } from "../src/openapi.js";

describe("the OpenAPI document's resume (W5-335)", () => {
  it("takes `agent` and `at`, the stop's time", () => {
    const document = openApiDocument("0.1.0") as { paths: Record<string, { post?: { requestBody?: { content?: Record<string, { schema?: { properties?: Record<string, { type?: string }> } }> } } }> };
    const schema = document.paths["/access/resume"]?.post?.requestBody?.content?.["application/json"]?.schema;
    expect(Object.keys(schema?.properties ?? {}).sort()).toEqual(["agent", "at"]);
    expect(schema?.properties?.["at"]?.type).toBe("string");
  });
});
