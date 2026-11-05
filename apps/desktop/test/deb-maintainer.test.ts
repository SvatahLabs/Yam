/**
 * The .deb names its maintainer (W5-1139).
 *
 * g9 continuation 2 (d1): once the test build's .deb was installed, `dpkg -l`
 * and `dpkg -L` warned "parsing file '/var/lib/dpkg/status' … package
 * 'yam-test': missing 'Maintainer' field". The maker takes the field from
 * package.json's author, and Yam's has none, so forge.config.ts gives it.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const config = readFileSync(new URL("../forge.config.ts", import.meta.url), "utf8");
const deb = config.slice(config.indexOf("new MakerDeb("), config.indexOf("new MakerDeb(") + 2_500);
const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as { author?: unknown; homepage?: string };

describe("the .deb's control file has a Maintainer (W5-1139)", () => {
  it("MakerDeb's options give one, as the maker writes it to the control file", () => {
    expect(deb).toMatch(/\n\s+maintainer: DEB_MAINTAINER,/);
    expect(config).toMatch(/const DEB_MAINTAINER = "[^"]+";/);
  });

  it("names Yam by its own homepage, since package.json has no author to take it from", () => {
    expect(pkg.author).toBeUndefined();
    const named = /const DEB_MAINTAINER = "([^"]+)";/.exec(config)?.[1] ?? "";
    expect(named).toContain(pkg.homepage!);
  });
});
