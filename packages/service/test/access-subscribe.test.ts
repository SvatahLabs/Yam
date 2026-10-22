/**
 * W3B-80, the service's half: a first subscribe to the broker's access events
 * that failed was dropped. Once open, the CLI's `subscribeAccess` opens the
 * stream again when it ends; but the first could fail — the broker not up yet,
 * starting, or replaced as the app opened — and the person's window, listening
 * the whole time, heard no request, answer or stop until another listener
 * came. Shown failing without the retry: the one subscribe fails, and the
 * request never reaches the window's stream.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { APP_SECRET_HEADER, createService, type RunningService } from "../src/index.js";
import { fakeApi, fakeProject } from "./fake-api.js";

const TOKEN = "test-token";
const SECRET = "app-secret";
let root: string;
let service: RunningService;
let tries = 0;
let emit: ((event: { readonly kind: string; readonly [key: string]: unknown }) => void) | undefined;

beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), "yam-access-subscribe-"));
  service = await createService({
    project: root,
    token: TOKEN,
    port: 0,
    appSecret: SECRET,
    api: fakeApi({
      loadProject: async () => fakeProject(root),
      // The broker is not up for the first try; it is for the next.
      subscribeAccess: async (onEvent) => {
        tries += 1;
        if (tries === 1) throw new Error("Yam's broker is not running.");
        emit = onEvent;
        return () => {
          emit = undefined;
        };
      },
    }),
  });
});
afterAll(async () => {
  await service.close();
  rmSync(root, { recursive: true, force: true });
});

describe("the service's first subscribe to the broker's events (W3B-80)", () => {
  it("is tried again when it fails, while the person listens", async () => {
    const abort = new AbortController();
    const response = await fetch(`http://127.0.0.1:${String(service.port)}/events/sse`, {
      headers: { authorization: `Bearer ${TOKEN}`, [APP_SECRET_HEADER]: SECRET },
      signal: abort.signal,
    });
    const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader();
    try {
      const deadline = Date.now() + 3_000;
      while (emit === undefined && Date.now() < deadline) await new Promise((done) => setTimeout(done, 50));
      expect(tries, "the first subscribe failed and nothing tried again").toBeGreaterThanOrEqual(2);
      emit!({ kind: "access.requested", request: { id: "ar_late", status: "pending" } });
      let read = "";
      while (!read.includes("ar_late")) {
        const { value, done } = await reader.read();
        if (done) break;
        read += value;
      }
      expect(read).toContain("event: access.requested");
    } finally {
      abort.abort();
    }
  });
});
