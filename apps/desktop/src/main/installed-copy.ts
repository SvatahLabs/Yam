/**
 * Whether this Yam is the installed copy (D3, YB-07), said once at start.
 *
 * Two copies of Yam with one bundle id — the installed one and a build run
 * from a checkout, or a second download — are one app to macOS: the
 * permissions a person gives one may be held for the other, and a client that
 * opens Yam opens the copy it last recorded. Nothing said which copy was
 * running, so a person gave Accessibility to one copy and watched the other
 * refuse. The app now says, in its window and once, where it runs and where
 * the other copy is, and leaves the person to choose: it neither blocks nor
 * moves anything.
 *
 * Only a packaged app on macOS whose bundle id is Yam's own: the test build
 * has an id of its own (forge.config.ts), and a run from source is no bundle.
 * Without Electron, so it is decided and tested here; `index.ts` asks it.
 */
import { execFile } from "node:child_process";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { dirname, join } from "node:path";
import { bundlePathOf } from "@svatah/yam-surface-control";

/** Yam's bundle id (forge.config.ts), which the installed copy and any other build of it share. */
export const YAM_BUNDLE_ID = "com.svatah.yam";
/** Where the installed copy is. */
export const INSTALLED_YAM = "/Applications/Yam.app";
/** How long Spotlight is given to list the copies, so a slow index never holds the start. */
const FIND_WAIT_MS = 5_000;

export interface CopyFacts {
  readonly platform: NodeJS.Platform;
  readonly packaged: boolean;
  /** `process.execPath`: `…/Yam.app/Contents/MacOS/Yam`. */
  readonly executable: string;
  /** The bundle id in a bundle's Info.plist. */
  readonly bundleIdOf?: (bundle: string) => string | undefined;
  /** Every bundle with this id that Spotlight knows of. */
  readonly copiesOf?: (bundleId: string) => Promise<readonly string[]>;
  readonly exists?: (path: string) => boolean;
  /** A path as the disk has it, so one copy reached by two names is one copy. */
  readonly real?: (path: string) => string;
}

export interface NotInstalled {
  /** Where this copy runs. */
  readonly here: string;
  /** The other copies with this bundle id, the installed one first. */
  readonly others: readonly string[];
  /** What the window says, naming both paths. */
  readonly said: string;
}

/** The bundle id in a bundle's Info.plist, read as text: the packager writes it as XML. */
export function bundleIdOf(bundle: string): string | undefined {
  try {
    const plist = readFileSync(join(bundle, "Contents", "Info.plist"), "utf8");
    return /<key>CFBundleIdentifier<\/key>\s*<string>([^<]+)<\/string>/.exec(plist)?.[1];
  } catch {
    return undefined;
  }
}

/** Every bundle with this id that Spotlight knows of; none when it does not answer in time. */
export function copiesOf(bundleId: string): Promise<readonly string[]> {
  return new Promise((done) => {
    execFile("mdfind", [`kMDItemCFBundleIdentifier == '${bundleId}'`], { timeout: FIND_WAIT_MS, encoding: "utf8" }, (error, stdout) => {
      done(error === null ? stdout.split("\n").filter((line) => line.endsWith(".app")) : []);
    });
  });
}

/**
 * What the window says when this Yam is not the installed copy (YB-07): it
 * runs from outside /Applications, or another copy has its bundle id. Both
 * paths are named, and what to do. Undefined when it is the one copy, or this
 * is not a packaged Yam on macOS.
 */
export async function notInstalledCopy(facts: CopyFacts): Promise<NotInstalled | undefined> {
  if (facts.platform !== "darwin" || !facts.packaged) return undefined;
  const real = facts.real ?? ((path: string) => {
    try {
      return realpathSync(path);
    } catch {
      return path;
    }
  });
  const exists = facts.exists ?? existsSync;
  const bundle = bundlePathOf(facts.executable);
  if (bundle === undefined) return undefined;
  const here = real(bundle);
  const id = (facts.bundleIdOf ?? bundleIdOf)(bundle);
  if (id !== YAM_BUNDLE_ID) return undefined;
  const found = await (facts.copiesOf ?? copiesOf)(id).catch(() => [] as readonly string[]);
  // The installed copy first, though Spotlight has not indexed it.
  const listed = [...(exists(INSTALLED_YAM) ? [INSTALLED_YAM] : []), ...found].map(real);
  const others = [...new Set(listed)].filter((one) => one !== here);
  const installed = dirname(here) === "/Applications";
  if (installed && others.length === 0) return undefined;
  return { here, others, said: copyWords(here, others, installed) };
}

function copyWords(here: string, others: readonly string[], installed: boolean): string {
  const elsewhere = others.join(", ");
  if (installed) {
    return (
      `Another copy of Yam is on this Mac, at ${elsewhere}, beside this one at ${here}. ` +
      "They share one bundle id, so macOS may hold the permissions you give Yam for either of them. Remove the other copy, so they stay with this one."
    );
  }
  const why = "macOS ties the permissions you give Yam to one copy, and agents open the copy that last ran.";
  const installedOne = others.find((one) => dirname(one) === "/Applications");
  const rest = others.filter((one) => one !== installedOne);
  const also = rest.length === 0 ? "" : ` ${rest.length === 1 ? "Another copy is" : "Other copies are"} at ${rest.join(", ")}.`;
  if (installedOne === undefined) {
    return `This Yam is not the installed copy: it runs from ${here}, and there is none at ${INSTALLED_YAM}.${also} ${why} Quit this one, move it to ${INSTALLED_YAM}, and open it from there.`;
  }
  return `This Yam is not the installed copy: it runs from ${here}, and the installed copy is ${installedOne}.${also} ${why} Quit this one and open ${installedOne}.`;
}

/** What was found, handed out the first time it is asked and never again (YB-07): the window says it once a run, however often it asks. */
export function onceOnly<T>(found: Promise<T | undefined>): () => Promise<T | undefined> {
  let left: Promise<T | undefined> | undefined = found;
  return async () => {
    const now = left;
    left = undefined;
    return now === undefined ? undefined : await now;
  };
}
