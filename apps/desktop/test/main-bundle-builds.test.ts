/**
 * The main process's bundle builds, as Forge builds it, and carries no
 * browser driver (W5-1060).
 *
 * At f70c0c8a `package:test` failed: Rollup could not resolve "kerberos" from
 * playwright-core/lib/utilsBundle.js. c101's stop-direct.ts imported
 * surface-control's index, whose probes.ts imports "playwright" for the
 * browser adapter's probe, so the main bundle took in playwright and
 * playwright-core, and with them an optional require no bundle can resolve.
 * No check built the main bundle, so the gate stayed green while the app could
 * not be packaged.
 *
 * This builds src/main/index.ts with vite.main.config.ts exactly as Forge's
 * Vite plugin does (its own `getConfig` over the file's config), in memory:
 * nothing is written, packaged or opened. It fails on an unresolved import,
 * and on any module of a browser driver in the bundle: the main process stops
 * agents and starts the service, and drives no browser itself.
 */
import { join } from "node:path";
import { getConfig } from "@electron-forge/plugin-vite/dist/config/vite.main.config.js";
import { build, loadConfigFromFile } from "vite";
import { describe, expect, it } from "vitest";

const root = join(import.meta.dirname, "..");

/** Forge's own environment for the main target (ViteConfig.js `resolveConfig`), from forge.config.ts's entries. */
const forgeEnv = {
  command: "build",
  mode: "production",
  root,
  forgeConfig: {
    build: [
      { entry: "src/main/index.ts", config: "vite.main.config.ts", target: "main" },
      { entry: "src/preload/index.ts", config: "vite.preload.config.ts", target: "preload" },
    ],
    renderer: [{ name: "main_window", config: "vite.renderer.config.ts" }],
  },
  forgeConfigSelf: { entry: "src/main/index.ts", config: "vite.main.config.ts", target: "main" },
} as unknown as Parameters<typeof getConfig>[0];

interface Built {
  readonly output: ReadonlyArray<{ readonly type: string; readonly fileName: string; readonly code?: string; readonly modules?: Record<string, unknown> }>;
}

describe("the main bundle (W5-1060)", () => {
  it("builds as Forge builds it, with no browser driver in it", async () => {
    const started = Date.now();
    const file = await loadConfigFromFile({ command: "build", mode: "production" }, join(root, "vite.main.config.ts"));
    const config = getConfig(forgeEnv, file?.config ?? {});
    const result = (await build({
      ...config,
      configFile: false,
      logLevel: "silent",
      build: { ...config.build, write: false, minify: false },
    })) as Built | Built[];
    const outputs = (Array.isArray(result) ? result : [result]).flatMap((one) => one.output);
    const main = outputs.find((one) => one.fileName === "main.js");
    expect(main?.type).toBe("chunk");
    const modules = outputs.flatMap((one) => Object.keys(one.modules ?? {}));
    // The stop's own modules are in it: the bundle is the app's, not an empty one.
    expect(modules.some((id) => id.includes("stop-direct"))).toBe(true);
    expect(modules.filter((id) => /[\\/]node_modules[\\/](\.pnpm[\\/])?(playwright|playwright-core)[@\\/]/.test(id))).toEqual([]);
    expect(modules.filter((id) => /adapter-playwright/.test(id))).toEqual([]);
    // Seconds, not a packaging run.
    expect(Date.now() - started).toBeLessThan(60_000);
  });
});
