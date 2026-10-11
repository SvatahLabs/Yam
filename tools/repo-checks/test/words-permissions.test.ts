/**
 * The words check knows every permission identifier the broker has (EX-04, CA-X01).
 *
 * `@svatah/yam-screens`' `PERMISSION_IDS` is what the words check calls a
 * permission identifier in rendered text. It is a copy, because the screens do
 * not depend on the contract; a permission added to the contract and not here
 * would be an identifier the check lets through, so the two lists are held equal.
 */
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { PERMISSION_IDS } from "@svatah/yam-screens";

const ROOT = resolve(import.meta.dirname, "..", "..", "..");

describe("the words check's permission identifiers (EX-04)", () => {
  it("are exactly the contract's", () => {
    const source = readFileSync(join(ROOT, "packages", "contract", "src", "access.ts"), "utf8");
    const block = source.slice(source.indexOf("export const PERMISSIONS = ["), source.indexOf("] as const satisfies readonly PermissionDescriptor[]"));
    const names = [...block.matchAll(/^\s{4}name: "([a-z]+\.[a-z]+)"/gm)].map((one) => one[1]);
    expect(names.length).toBeGreaterThan(10);
    expect([...PERMISSION_IDS].sort()).toEqual([...names].sort());
  });
});
