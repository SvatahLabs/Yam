import { defineConfig } from "vitest/config";

/**
 * One test file at a time (CA-K04). The X11 files drive a real X server —
 * windows, the pointer, the keyboard and the keymap are the server's, not a
 * file's — so two at once inject into each other's windows and read each
 * other's presses. The unit files are fast enough not to need the parallelism.
 */
export default defineConfig({
  test: {
    fileParallelism: false,
  },
});
