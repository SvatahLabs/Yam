/**
 * 'A page' gives its own way's reason (W5-1006). With the browser Yam drives
 * not installed, the app's Session said "Needs a browser started with remote
 * control turned on." — bidi's reason, the first not-ready row in the
 * broker's order — beside a panel that said the browser was not installed.
 */
import { describe, expect, it } from "vitest";
import { CONNECT_KINDS, kindNotReadyWords } from "../src/index.js";

const page = CONNECT_KINDS.find((one) => one.adapters.includes("playwright"))!;
// The broker's order, as g7's c1c read it: bidi before playwright.
const row = (adapter: string, available: boolean) => ({ adapter, available, registered: true, platform: [] as string[] });

describe("a kind's reason is its own way's, in the kind's order (W5-1006)", () => {
  it("says Yam's browser is not installed, not bidi's reason, when neither is ready", () => {
    expect(kindNotReadyWords(page, [row("bidi", false), row("playwright", false)], "linux")).toBe("Needs the browser Yam drives, which is not installed.");
  });

  it("says bidi's reason when only bidi is not ready", () => {
    expect(kindNotReadyWords(page, [row("bidi", false), row("playwright", true)], "linux")).toBe("Needs a browser started with remote control turned on.");
  });

  it("says nothing of a way it does not have", () => {
    expect(kindNotReadyWords(page, [row("process", false)], "linux")).toBe("Not ready on this computer.");
  });
});
