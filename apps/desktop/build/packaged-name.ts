import { join } from "node:path";

/** The test build's own product name, used for its bundle and for the folder its data is kept in (W2U-92). */
export const TEST_PRODUCT_NAME = "Yam Test";

/** The package.json packed into the app: the test build's under its own product name, so Electron keeps its data apart from the person's Yam. */
export function packagedManifest<M extends { productName: string }>(manifest: M, testBuild: boolean): M {
  return testBuild ? { ...manifest, productName: TEST_PRODUCT_NAME } : manifest;
}

/**
 * The test build's broker, kept apart from the person's too (W3B-26): a state
 * and a registry of its own under the test build's data folder, for the service
 * the app starts and the broker it starts. W2U-92 moved Electron's folder and
 * left these where a broker keeps them when nothing moves it — the person's own
 * ~/Library/Application Support/yam. A state a suite gives the app is kept, and
 * the person's build is never moved: nothing sets this in a shipped path.
 */
export function testBuildBroker(name: string, userData: string, env: Readonly<Record<string, string | undefined>>): Record<string, string> {
  if (name !== TEST_PRODUCT_NAME || (env["YAM_BROKER_STATE_DIR"] ?? "").trim() !== "") return {};
  const state = join(userData, "broker");
  return { YAM_BROKER_STATE_DIR: state, YAM_TEST_REGISTRY: "1", YAM_STOP_REGISTRY: join(state, "registry") };
}
