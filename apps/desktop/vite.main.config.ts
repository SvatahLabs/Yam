import { defineConfig } from "vite";

/**
 * The main process. Node, not a browser: `electron` and every `node:` module are
 * external so Vite bundles the app's own code and nothing else.
 *
 * `entryFileNames` is explicit because Forge looks for `.vite/build/main.js` and
 * the source is `src/main/index.ts`. Without it this and the preload build would
 * both write `index.js`, and the second would overwrite the first — which is
 * exactly what happened the first time.
 *
 * The output is CommonJS, which is Forge's own template layout and the reason
 * `apps/desktop/package.json` has no `"type": "module"`: a sandboxed preload has no
 * ES module loader (Electron's security checklist requires the sandbox), so the
 * preload must be CJS, and having the two halves of one process disagree about
 * their module system buys nothing.
 *
 * "playwright" is external too, and is never loaded here (W5-1060). The stop
 * written with the service gone (stop-direct.ts) imports surface-control's
 * index, whose probes.ts imports "playwright" for the browser adapter's probe.
 * Bundled, that took playwright and playwright-core into main.js, and with them
 * optional requires no bundle resolves ("kerberos" on Linux, fsevents.node on
 * macOS), so the app did not package. The main process stops agents and starts
 * the service; it drives no browser and runs no probe. The narrow way is a
 * subpath export of the stop's own modules, which stop-direct.ts would import
 * instead (asked of surface-control in W5-1060's row); until then the import is
 * left to a require that main never makes. main-bundle-builds.test.ts builds
 * this bundle as Forge does and fails if a browser driver is in it.
 */
export default defineConfig({
  build: {
    rollupOptions: {
      external: ["electron", /^node:/, "playwright"],
      output: { entryFileNames: "main.js" },
    },
  },
});
