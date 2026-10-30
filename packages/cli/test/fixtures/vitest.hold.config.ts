/**
 * This package's vitest configuration, running fixtures/hold-worker.ts alone
 * (worker-ends-with-run.test.ts, W4-80): what is shown of a worker is what the
 * package's own suite does.
 */
import { mergeConfig } from "vitest/config";
import base from "../../vitest.config.js";

export default mergeConfig(base, { test: { include: ["test/fixtures/hold-worker.ts"] } });
