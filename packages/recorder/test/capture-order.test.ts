/**
 * `yam record` says each step before the binding it made (W5-1055).
 *
 * g7's GNOME pass (R/g7/out/r2/term-record.typescript.err): a click on the Send paragraph printed
 * "home.send: bound from what you did" above "Click the send", the step it belongs to. capture's bindNow logged the
 * binding as soon as it was written, before the sentence that uses it reached onStep. The line is held per element
 * and said after its step.
 */
import { describe, expect, it } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BindingsStore } from "@svatah/yam-bindings";
import type { Capabilities, ObservedEvent } from "@svatah/yam-surface";
import { capture } from "../src/capture.js";
import { RecordedSurface, recordedPage } from "./recorded-surface.js";

/** The recorded login page, as a surface that observes a person: they click, then type into the same field. */
class ObservingSurface extends RecordedSurface {
  constructor(private readonly events: readonly ObservedEvent[]) {
    super(recordedPage("/login"));
  }
  override capabilities(): Capabilities {
    return { ...super.capabilities(), observe: true };
  }
  async observe(handler: (event: ObservedEvent) => void | Promise<void>): Promise<void> {
    for (const event of this.events) await handler(event);
  }
}

describe("`yam record` says each step before its binding (W5-1055)", () => {
  it("prints the step, then the line that says its element was bound, once per element", async () => {
    const said: string[] = [];
    const surface = new ObservingSurface([
      { kind: "click", ref: "h43" },
      { kind: "type", ref: "h43", value: "ada", secret: false },
    ]);
    const outcome = await capture({
      surface,
      store: BindingsStore.empty(mkdtempSync(join(tmpdir(), "yam-capture-order-"))),
      name: "order",
      startUrl: "http://127.0.0.1:4173/login",
      onStep: (text) => said.push(`step: ${text}`),
      log: (line) => said.push(`log: ${line}`),
    });
    const click = said.findIndex((one) => one.startsWith("step: Click"));
    const bound = said.findIndex((one) => one.endsWith(": bound from what you did"));
    expect(click, said.join("\n")).toBeGreaterThanOrEqual(0);
    expect(bound, said.join("\n")).toBeGreaterThanOrEqual(0);
    expect(bound, `the binding was said before its step:\n${said.join("\n")}`).toBe(click + 1);
    expect(said.filter((one) => one.endsWith(": bound from what you did")), "an element bound once is said once").toHaveLength(1);
    expect(said.filter((one) => one.startsWith("step: Type"))).toHaveLength(1);
    expect(outcome).toBeDefined();
  });
});
