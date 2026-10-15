/** The test build's own product name, used for its bundle and for the folder its data is kept in (W2U-92). */
export const TEST_PRODUCT_NAME = "Yam Test";

/** The package.json packed into the app: the test build's under its own product name, so Electron keeps its data apart from the person's Yam. */
export function packagedManifest<M extends { productName: string }>(manifest: M, testBuild: boolean): M {
  return testBuild ? { ...manifest, productName: TEST_PRODUCT_NAME } : manifest;
}
