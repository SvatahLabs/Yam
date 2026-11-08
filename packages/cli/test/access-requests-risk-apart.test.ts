/**
 * W5-1417 (the wave 5 re-verify, rg): `yam access requests` read "it would
 * Chrome can open local files and addresses, and a drop puts a file into a
 * page.": the broker says a sensitive app's risk first among a batch's lines,
 * and the listing put "it would" before it, as the watch no longer does
 * (W3B-54). The risks are their own lines, before what the batch would do.
 */
import { describe, expect, it } from "vitest";
import { requestListed } from "../src/commands/access.js";

const REQUEST = {
  id: "ar_690046d27453308e24fb3754",
  principal: "p_vgc",
  batch: "b_1",
  asks: [
    { permission: "window.list", scope: ["GNOME Shell"] },
    { permission: "input.pointer", scope: ["GNOME Shell"] },
  ],
  preview: ["Chrome can open local files and addresses, and a drop puts a file into a page.", "GNOME Shell starts programs and searches your computer.", "click in Chrome"],
  risk: "high",
};

describe("yam access requests says an app's risk apart from what the batch would do (W5-1417)", () => {
  it("never puts 'it would' before a risk", () => {
    const lines = requestListed(REQUEST).split("\n").map((line) => line.trim());
    expect(lines.filter((line) => line.startsWith("it would"))).toEqual(["it would click in Chrome"]);
    expect(lines).toContain("Chrome can open local files and addresses, and a drop puts a file into a page.");
    expect(lines).toContain("GNOME Shell starts programs and searches your computer.");
    expect(lines.indexOf("GNOME Shell starts programs and searches your computer.")).toBeLessThan(lines.indexOf("it would click in Chrome"));
  });
});
