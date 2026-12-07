import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";

/**
 * The packaged build the Playwright suites drive (P10-F7), shared by
 * `shell.spec.ts` and `record-in-do.spec.ts` so they cannot look in different
 * places (0.2.11).
 *
 * `out-test` first — the suites' own build, product name "Yam Test", bundle id
 * `com.svatah.yam.test`, made by `node scripts/package-app.mjs --test`. It exists so
 * these cases and the desktop gate can run at the same time: both stop leftovers
 * by executable path and both used to package into `out/`, so each stopped the
 * other's application mid-case, and a person's own app was in the line of fire
 * as well.
 *
 * `out/` is still accepted, because a checkout that has only packaged the
 * product should still be able to run the suites — it simply cannot then run
 * them *beside* a gate, which the contract in `apps/desktop/README.md` says.
 *
 * `record-in-do.spec.ts` used to look in `out/` alone, for `Yam.app`: with only
 * the suites' own build packaged, as the guest run of 0.2.11 had, its three cases
 * skipped while `shell.spec.ts` ran, and nothing said so but "3 skipped".
 */
export function packagedApp(appDir: string): string | undefined {
  for (const [directory, product] of [
    ["out-test", "Yam Test"],
    ["out", "Yam"],
  ] as const) {
    const out = join(appDir, directory);
    if (!existsSync(out)) continue;
    for (const entry of readdirSync(out)) {
      const mac = join(out, entry, `${product}.app`, "Contents", "MacOS", product);
      if (existsSync(mac)) return mac;
      for (const name of [`${product}.exe`, product.toLowerCase().replace(/ /g, "-"), product]) {
        const other = join(out, entry, name);
        if (existsSync(other)) return other;
      }
    }
  }
  return undefined;
}

/** Why a suite skipped, when there is nothing to drive. */
export const NO_PACKAGED_APP =
  "No packaged app under apps/desktop/out-test or apps/desktop/out: run `node scripts/package-app.mjs --test` first.";
