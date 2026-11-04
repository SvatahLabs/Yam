/*
 * Who chooses, in a person's words, where Record offers it (W5-901's desktop
 * half; R/c82/screens-change.md). RecordView.gateways' labels led with the
 * service's ids, "human", "anthropic" and "fake", which the desktop's Record
 * draws where a person picks who chooses; the cockpit says "You, in the
 * browser", "Claude, a model" and "A stand-in for tests". Each label now leads
 * with those words, and the part before " — " is them.
 */
import { describe, expect, it } from "vitest";
import { fakeService, loadRecord } from "../src/index.js";

type Gateways = { gateways: readonly { id: string; label: string; available: boolean }[] };
const WHO = { human: "You, in the browser", anthropic: "Claude, a model", fake: "A stand-in for tests" } as const;

describe("Record's gateways lead with who chooses, in a person's words (W5-901)", () => {
  for (const project of [{ gateway: { credential: false, display: true } }, { gateway: { credential: true, display: false } }]) {
    it(`with ${JSON.stringify(project.gateway)}`, async () => {
      const state = (await loadRecord(fakeService({ project: project as never }), {})) as unknown as Gateways;
      expect(state.gateways.map((one) => one.id)).toEqual(["human", "anthropic", "fake"]);
      for (const one of state.gateways) {
        expect(one.label.split(" — ")[0], one.label).toBe(WHO[one.id as keyof typeof WHO]);
        expect(one.label, "no service id leads it").not.toMatch(/^(human|anthropic|fake)\b/);
      }
    });
  }
});
