/**
 * The broker writes screenshots only into its own store (PA-20, CA-F10,
 * design §11.5).
 *
 * At `e5cd7c2` both `screenshot` and `act screenshot` handed the caller's path
 * to the adapter, which wrote there: a browser's PNG, or a terminal's text,
 * over any file this user can write. Each case below asks for a path outside
 * the store and checks what reached the disk, not what the answer said.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { AgentSurface } from "@svatah/yam-surface";
import {
  createAdapterFactory,
  createScreenshotStore,
  createSessionStore,
  dispatchAct,
  dispatchConnect,
  dispatchScreenshot,
  type DispatchContext,
} from "../src/index.js";

const made: string[] = [];
afterEach(() => {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true });
});
const scratch = (): string => {
  const dir = mkdtempSync(join(tmpdir(), "yam-shot-test-"));
  made.push(dir);
  return dir;
};

/** A surface that writes what an adapter writes: a file at the path it is given. */
function writingSurface(): { surface: AgentSurface; paths: string[] } {
  const paths: string[] = [];
  const write = (path: string): void => {
    paths.push(path);
    writeFileSync(path, "PNG");
  };
  const surface = {
    kind: "web",
    capabilities: () => ({ screenshot: true }),
    open: vi.fn().mockResolvedValue(undefined),
    close: vi.fn().mockResolvedValue(undefined),
    snapshot: vi.fn().mockResolvedValue({ tree: "", hash: "h", nodes: 0 }),
    act: vi.fn().mockImplementation(async (action: string, _ref: unknown, args?: { path?: string }) => {
      if (action === "screenshot") {
        write(String(args?.path));
        return { ok: true, value: args?.path };
      }
      return { ok: true };
    }),
    read: vi.fn().mockResolvedValue("http://example.test/"),
    check: vi.fn().mockResolvedValue({ ok: true }),
    describe: vi.fn().mockResolvedValue({ role: "button", name: "Go" }),
    screenshot: vi.fn().mockImplementation(async (path: string) => write(path)),
  } as unknown as AgentSurface;
  return { surface, paths };
}

async function open(surface: AgentSurface, store: string): Promise<{ ctx: DispatchContext; session: string }> {
  const ctx: DispatchContext = { sessions: createSessionStore(), screenshots: createScreenshotStore(store) };
  const connected = (await dispatchConnect(ctx, {
    url: "http://example.test/",
    adapter: "playwright",
    adapterFactory: createAdapterFactory(async () => surface, () => ["playwright"]),
  })) as { result: { sessionId: string } };
  return { ctx, session: connected.result.sessionId };
}

describe("screenshots go only into the broker's store (PA-20)", () => {
  it("`screenshot` ignores a caller's path and writes inside the store", async () => {
    const store = join(scratch(), "screenshots");
    const elsewhere = join(scratch(), "victim.png");
    writeFileSync(elsewhere, "keep me");
    const { surface, paths } = writingSurface();
    const { ctx, session } = await open(surface, store);

    const answer = (await dispatchScreenshot(ctx, { session, path: elsewhere })) as {
      status: string;
      result: { path: string };
    };

    expect(answer.status).toBe("succeeded");
    expect(readFileSync(elsewhere, "utf8")).toBe("keep me");
    expect(paths).toEqual([answer.result.path]);
    expect(dirname(answer.result.path)).toBe(store);
    expect(readFileSync(answer.result.path, "utf8")).toBe("PNG");
  });

  it("a relative path is not resolved against the broker's working directory", async () => {
    const store = join(scratch(), "screenshots");
    const { surface, paths } = writingSurface();
    const { ctx, session } = await open(surface, store);
    const relative = `yam-test-${process.pid}-should-not-exist.png`;

    await dispatchScreenshot(ctx, { session, path: relative });

    expect(existsSync(join(process.cwd(), relative))).toBe(false);
    expect(dirname(paths[0]!)).toBe(store);
  });

  it("`act screenshot` ignores `args.path` too", async () => {
    const store = join(scratch(), "screenshots");
    const elsewhere = join(scratch(), "victim.txt");
    writeFileSync(elsewhere, "keep me");
    const { surface, paths } = writingSurface();
    const { ctx, session } = await open(surface, store);

    const answer = (await dispatchAct(ctx, { session, action: "screenshot", args: { path: elsewhere } })) as {
      status: string;
      result: { value: string };
    };

    expect(answer.status).toBe("succeeded");
    expect(readFileSync(elsewhere, "utf8")).toBe("keep me");
    expect(paths).toHaveLength(1);
    expect(dirname(paths[0]!)).toBe(store);
    expect(answer.result.value).toBe(paths[0]);
  });

  it.skipIf(process.platform === "win32")("the store and its files are the owner's alone", async () => {
    const store = join(scratch(), "screenshots");
    const { surface } = writingSurface();
    const { ctx, session } = await open(surface, store);

    const answer = (await dispatchScreenshot(ctx, { session })) as { result: { path: string } };

    expect(statSync(store).mode & 0o777).toBe(0o700);
    expect(statSync(answer.result.path).mode & 0o777).toBe(0o600);
  });

  it("a screenshot nobody consumed is swept by a later one", () => {
    const dir = join(scratch(), "screenshots");
    let clock = 1_000_000;
    const store = createScreenshotStore(dir, { keepMs: 60_000, now: () => clock });
    const first = store.next();
    writeFileSync(first, "PNG");
    utimesSync(first, new Date(clock / 1000), new Date(clock / 1000));
    clock += 61_000;
    store.next();
    expect(existsSync(first)).toBe(false);
  });
});
