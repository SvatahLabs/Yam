/**
 * W5-1269 (wave 5's verification, the views): the reviewed frames
 * access-gone-again-stopped-80x24 and -120x40, which are on the owner's
 * contact sheet, said "You stopped every agent in cockpit.": their fixture
 * stopped with by "You (cockpit)", a value no code writes (the cockpit writes
 * STOPPED_BY.cockpit, "You (the cockpit)"). A frame drawn from words Yam never
 * says shows the owner a sentence the real cockpit never shows. Every stop a
 * test here gives a person's name to is one Yam writes.
 */
import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { STOPPED_BY } from "@svatah/yam-screens";

const HERE = dirname(fileURLToPath(import.meta.url));
const WRITTEN = new Set<string>(Object.values(STOPPED_BY));

describe("the stops the cockpit's tests draw (W5-1269)", () => {
  it("name a person only as Yam writes it", () => {
    const unwritten: string[] = [];
    for (const name of readdirSync(HERE).filter((one) => /\.test\.tsx?$/.test(one))) {
      for (const [, by] of readFileSync(join(HERE, name), "utf8").matchAll(/\bby: "(You \([^"]*\))"/g)) {
        if (!WRITTEN.has(by!)) unwritten.push(`${name}: ${by!}`);
      }
    }
    expect(unwritten).toEqual([]);
  });
});
