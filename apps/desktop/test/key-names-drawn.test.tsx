// @vitest-environment jsdom
/**
 * The window names the keys of the system it runs on (W3B-44).
 *
 * The app drew macOS's key glyphs everywhere: "Search or run a command ⌘K",
 * the status bar's "⌘K commands", the toolbar's "2 more in ⌘K", the request
 * panel's "⌘⇧A moves here." and Run's "⌘↵". p1 and g1 saw them on Ubuntu
 * (progress/wave-5.md, at b441597c; R/g1b/shots/proof1-20s.png), where there
 * is no ⌘ key: the key that does it there is Ctrl, and Linux and Windows write
 * a chord as words joined by "+".
 *
 * The window is drawn here once per system, as the renderer learns its system
 * today, from its user agent: Electron's own, for each.
 */
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, waitFor } from "@testing-library/react";
import { access, mountShell, pending, type Mounted } from "./shell-harness.js";

/** Electron's user agent on each system, as the window reports it. */
const AGENT = {
  darwin: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Yam/0.2.0 Chrome/138 Electron/37 Safari/537.36",
  linux: "Mozilla/5.0 (X11; Linux aarch64) AppleWebKit/537.36 (KHTML, like Gecko) Yam/0.2.0 Chrome/138 Electron/37 Safari/537.36",
  win32: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Yam/0.2.0 Chrome/138 Electron/37 Safari/537.36",
} as const;

/** What each system calls the palette's key, the request's and Run's. */
const NAMES = {
  darwin: { palette: "⌘K", request: "⌘⇧A", run: "⌘↵" },
  linux: { palette: "Ctrl+K", request: "Ctrl+Shift+A", run: "Ctrl+Enter" },
  win32: { palette: "Ctrl+K", request: "Ctrl+Shift+A", run: "Ctrl+Enter" },
} as const;

const GLYPHS = /[⌘⌥⇧⌃⎋↵]/;

afterEach(() => {
  cleanup();
  Reflect.deleteProperty(window.navigator, "userAgent");
});

/** The window, with a request waiting, on this system. */
async function windowOn(platform: keyof typeof AGENT): Promise<Mounted> {
  Object.defineProperty(window.navigator, "userAgent", { value: AGENT[platform], configurable: true });
  const shell = await mountShell(access({ requests: [pending("ar_keys")] }));
  shell.fire({ kind: "access.requested", request: pending("ar_keys") });
  return shell;
}

const text = (root: ParentNode, selector: string): string => {
  const found = root.querySelector(selector);
  expect(found, `${selector} is not drawn`).not.toBeNull();
  return found!.textContent ?? "";
};

describe("the window names the keys of the system it runs on (W3B-44)", () => {
  for (const platform of ["darwin", "linux", "win32"] as const) {
    const names = NAMES[platform];
    it(`on ${platform}: ${names.palette}, ${names.request} and ${names.run}`, async () => {
      const shell = await windowOn(platform);
      const root = shell.container;
      expect(text(root, "#open-command-palette .sv-kbd"), "the search button").toBe(names.palette);
      expect(text(root, ".sv-statusbar-keys"), "the status bar").toContain(`${names.palette} commands`);
      expect(text(root, "#toolbar-in-palette"), "the toolbar's count").toMatch(new RegExp(`^\\d+ more in ${names.palette.replace(/[+]/g, "\\+")}$`));
      const guard = await waitFor(() => text(root, "#request-panel .sv-request-guard"));
      expect(guard, "the request panel").toContain(`${names.request} moves here.`);

      fireEvent.click(root.querySelector("#rail-flows")!);
      await waitFor(() => expect(text(root, "#toolbar-title")).toBe("Flows"));
      expect(text(root, '[data-toolbar-action="run.flow"] .sv-kbd'), "Flows' Run").toBe(names.run);

      fireEvent.keyDown(window, { key: "k", ...(platform === "darwin" ? { metaKey: true } : { ctrlKey: true }) });
      const run = await waitFor(() => {
        const row = root.ownerDocument.querySelector('button.sv-palette-row[aria-label="Run"]');
        expect(row, "the palette opens on its key, with Run").not.toBeNull();
        return row!;
      });
      expect(text(run, ".sv-kbd"), "the palette's Run").toBe(names.run);

      if (platform !== "darwin") expect(root.ownerDocument.body.textContent ?? "", "a macOS glyph is drawn").not.toMatch(GLYPHS);
    });
  }
});
