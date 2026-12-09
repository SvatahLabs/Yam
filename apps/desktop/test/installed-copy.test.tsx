// @vitest-environment jsdom
/**
 * The app says, once, when it is not the installed copy (D3, YB-07).
 *
 * Two copies of Yam with one bundle id are one app to macOS: a person gave
 * Accessibility to one and watched the other refuse, and nothing said which
 * copy ran. At start the app looks — outside /Applications, or another copy
 * with its bundle id — and its window names both paths in a note above the
 * screen, once a run, which blocks nothing.
 */
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { INSTALLED_YAM, YAM_BUNDLE_ID, notInstalledCopy, onceOnly, type CopyFacts } from "../src/main/installed-copy.js";
import { CopyNote, useCopyWarning } from "../src/renderer/shell/parts.js";

afterEach(() => {
  cleanup();
  delete (window as unknown as { yam?: unknown }).yam;
});

const BUILT = "/Users/someone/Workspace/Yam/apps/desktop/out/Yam-darwin-arm64/Yam.app";
const exe = (bundle: string): string => `${bundle}/Contents/MacOS/Yam`;

/** A Mac with these copies of Yam on it, all with Yam's bundle id unless said. */
function mac(executable: string, copies: readonly string[], ids: Record<string, string> = {}): CopyFacts {
  return {
    platform: "darwin",
    packaged: true,
    executable,
    bundleIdOf: (bundle) => ids[bundle] ?? YAM_BUNDLE_ID,
    copiesOf: () => Promise.resolve(copies),
    exists: (path) => copies.includes(path),
    real: (path) => path,
  };
}

// macOS bundles at POSIX paths (`/Applications/Yam.app`); there is no installed copy on Windows.
describe.skipIf(process.platform === "win32")("whether this Yam is the installed copy (YB-07)", () => {
  it("says nothing for the one copy, in /Applications", async () => {
    expect(await notInstalledCopy(mac(exe(INSTALLED_YAM), [INSTALLED_YAM]))).toBeUndefined();
  });

  it("names both paths when it runs from a build and the installed copy is in /Applications", async () => {
    const found = await notInstalledCopy(mac(exe(BUILT), [BUILT, INSTALLED_YAM]));
    expect(found?.here).toBe(BUILT);
    expect(found?.others).toEqual([INSTALLED_YAM]);
    expect(found?.said).toBe(
      `This Yam is not the installed copy: it runs from ${BUILT}, and the installed copy is ${INSTALLED_YAM}. ` +
        `macOS ties the permissions you give Yam to one copy, and agents open the copy that last ran. Quit this one and open ${INSTALLED_YAM}.`,
    );
  });

  it("finds the installed copy though Spotlight has not indexed it", async () => {
    const facts = { ...mac(exe(BUILT), []), exists: (path: string) => path === INSTALLED_YAM };
    expect((await notInstalledCopy(facts))?.said).toContain(`the installed copy is ${INSTALLED_YAM}`);
  });

  it("names where it runs and where the installed copy belongs when there is none", async () => {
    const said = (await notInstalledCopy(mac(exe("/Users/someone/Downloads/Yam.app"), [])))?.said ?? "";
    expect(said).toContain("it runs from /Users/someone/Downloads/Yam.app");
    expect(said).toContain(`there is none at ${INSTALLED_YAM}`);
    expect(said).toContain(`move it to ${INSTALLED_YAM}`);
  });

  it("names another copy with its bundle id beside the installed one", async () => {
    const found = await notInstalledCopy(mac(exe(INSTALLED_YAM), [INSTALLED_YAM, BUILT]));
    expect(found?.said).toBe(
      `Another copy of Yam is on this Mac, at ${BUILT}, beside this one at ${INSTALLED_YAM}. ` +
        "They share one bundle id, so macOS may hold the permissions you give Yam for either of them. Remove the other copy, so they stay with this one.",
    );
  });

  it("says nothing for the test build, off macOS, or from source", async () => {
    const test = "/tmp/out-test/Yam Test.app";
    expect(await notInstalledCopy(mac(exe(test), [test, INSTALLED_YAM], { [test]: "com.svatah.yam.test" }))).toBeUndefined();
    expect(await notInstalledCopy({ ...mac(exe(BUILT), [BUILT, INSTALLED_YAM]), platform: "linux" })).toBeUndefined();
    expect(await notInstalledCopy({ ...mac(exe(BUILT), [BUILT, INSTALLED_YAM]), packaged: false })).toBeUndefined();
    expect(await notInstalledCopy(mac("/opt/homebrew/bin/electron", [INSTALLED_YAM]))).toBeUndefined();
  });

  it("is handed out once a run, however often the window asks", async () => {
    const ask = onceOnly(Promise.resolve("said"));
    expect(await ask()).toBe("said");
    expect(await ask()).toBeUndefined();
  });
});

function Shown(): React.JSX.Element | null {
  const [said, read] = useCopyWarning();
  return said === undefined ? null : <CopyNote said={said} onDone={read} />;
}

// The note is fed by the macOS-only check above.
describe.skipIf(process.platform === "win32")("the window's note (YB-07)", () => {
  it("names both paths above the screen, once, and goes when read", async () => {
    const ask = onceOnly(notInstalledCopy(mac(exe(BUILT), [BUILT, INSTALLED_YAM])));
    (window as unknown as { yam: unknown }).yam = {
      copyWarning: async () => {
        const found = await ask();
        return found === undefined ? null : { said: found.said, here: found.here, others: found.others };
      },
    };
    const first = render(<Shown />);
    await waitFor(() => expect(first.container.querySelector("#copy-warning")).not.toBeNull());
    const note = first.container.querySelector("#copy-warning")!;
    expect(note.getAttribute("role")).toBe("note");
    expect(note.textContent).toContain(BUILT);
    expect(note.textContent).toContain(INSTALLED_YAM);
    fireEvent.click(first.container.querySelector("#copy-warning-ok")!);
    expect(first.container.querySelector("#copy-warning")).toBeNull();
    first.unmount();
    // A window opened again in the same run says nothing more.
    const again = render(<Shown />);
    await new Promise((done) => setTimeout(done, 50));
    expect(again.container.querySelector("#copy-warning")).toBeNull();
  });

  it("says nothing where the bridge has no such call", async () => {
    const shown = render(<Shown />);
    await new Promise((done) => setTimeout(done, 50));
    expect(shown.container.querySelector("#copy-warning")).toBeNull();
  });
});
