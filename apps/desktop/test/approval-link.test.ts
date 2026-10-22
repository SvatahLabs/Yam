/**
 * Yam's approval link (PA-18; CA-D08): only `yam://access/requests/<id>` is
 * read, and it names a request, never an answer.
 */
import { describe, expect, it } from "vitest";
import { linkInArguments, requestOfLink } from "../src/main/links.js";

describe("the approval link (CA-D08)", () => {
  it("reads the request a link names", () => {
    expect(requestOfLink("yam://access/requests/ar_0123abcd")).toBe("ar_0123abcd");
  });

  it("ignores anything else, and anything added to it", () => {
    for (const link of [
      "yam://access/requests/ar_0123abcd?approve=1",
      "yam://access/requests/ar_0123abcd#approve",
      "yam://access/requests/ar_0123abcd/approve",
      "yam://someone@access/requests/ar_0123abcd",
      "yam://access:1/requests/ar_0123abcd",
      "yam://access/requests/AR_0123ABCD",
      "yam://access/requests/ar_01",
      "yam://access/requests/",
      "yam://elsewhere/requests/ar_0123abcd",
      "https://access/requests/ar_0123abcd",
      "not a link",
    ]) expect(requestOfLink(link), link).toBeUndefined();
  });

  it("finds a link among the arguments Linux starts the app with", () => {
    expect(linkInArguments(["/opt/Yam/yam", "--no-sandbox", "yam://access/requests/ar_0123abcd"])).toBe("yam://access/requests/ar_0123abcd");
    expect(linkInArguments(["/opt/Yam/yam"])).toBeUndefined();
  });
});
