/**
 * The sample screens show only what can happen together (W2U-23; W3A-79).
 *
 * The contact sheet the owner signs off on, and every pass, draw the app's
 * fixture states (`see/states.ts`) over two recorded files. The sheet
 * reviews found five places where they put side by side what the product
 * cannot show at once, and W2U-23 changed the data. Nothing held it there:
 * with the data put back, only the cockpit's goldens failed, because they
 * share two of the files — the app's passes and tests stayed green, since
 * the passes measure what is drawn, not whether it can happen. These read
 * the states for each of the five, by the rule the product follows.
 */
import { basename } from "node:path";
import { describe, expect, it } from "vitest";
import { scopeCovers } from "@svatah/yam-surface-control";
import { bridgeScript } from "./see/host.js";
import { SEE_STATES, type SeeState } from "./see/states.js";

type Raw = Record<string, unknown>;
const raw = (value: unknown): Raw => (typeof value === "object" && value !== null ? (value as Raw) : {});
const list = (value: unknown): Raw[] => (Array.isArray(value) ? (value as unknown[]).map(raw) : []);
const text = (value: unknown): string => (typeof value === "string" ? value : "");

const statusOf = (state: SeeState): Raw => raw(state.responses.access?.status);
const agentsOf = (state: SeeState): Raw[] => list(raw(state.responses.access?.agents)["agents"]);
const sessionsOf = (state: SeeState): Raw[] => list(raw(raw(state.responses.surface?.sessions)["result"])["sessions"]);

describe("the sample screens show only what can happen together (W2U-23)", () => {
  it("draws no request a permission it lists would have allowed: the broker would not have asked", () => {
    const asked: string[] = [];
    for (const state of SEE_STATES) {
      const status = statusOf(state);
      const grants = list(status["grants"]).filter((grant) => text(grant["effect"]) === "" || grant["effect"] === "allow");
      for (const request of list(status["requests"]).filter((one) => text(one["status"]) === "" || one["status"] === "pending")) {
        const who = [text(request["principal"]), text(request["agent"])].filter((one) => one !== "");
        /*
         * Except what the approval bundle asks whole (design §4, "Use
         * application"; wave 3b): a real broker on Linux, with the whole
         * screen allowed, asked "see the windows of gedit" beside the pointer
         * and the keys in gedit (access-linux-3b.json). The bundle is
         * screen.view, input.pointer and input.keyboard on one application.
         */
        const asks = list(request["asks"]);
        const bundled = (ask: Raw): boolean =>
          ask["permission"] === "screen.view" &&
          ["input.pointer", "input.keyboard"].every((permission) => asks.some((other) => other["permission"] === permission && JSON.stringify(other["scope"]) === JSON.stringify(ask["scope"])));
        for (const ask of asks.filter((one) => !bundled(one))) {
          const permission = text(ask["permission"]) as Parameters<typeof scopeCovers>[0];
          for (const entry of (ask["scope"] as unknown[] | undefined) ?? []) {
            const [program = "", ...args] = text(entry).split(/\s+/);
            const check = permission === "program.start" ? { permission, target: program, args } : { permission, target: text(entry) };
            const covering = grants.find(
              (grant) => who.includes(text(grant["principal"])) && grant["permission"] === permission && ((grant["scope"] as unknown[] | undefined) ?? []).some((scope) => scopeCovers(permission, text(scope), check)),
            );
            if (covering !== undefined) asked.push(`${state.name}: ${text(request["id"])} asks ${permission} ${text(entry)}, which ${text(covering["id"])} already allows`);
          }
        }
      }
    }
    expect(asked).toEqual([]);
  });

  it("draws a session an agent holds only beside that hold in Access, and the agent connected", () => {
    const sessions = SEE_STATES.flatMap((state) => sessionsOf(state).map((one) => [state, one] as const));
    expect(sessions.length, "no state draws a session").toBeGreaterThan(0);
    const unheld = sessions
      .filter(([, session]) => text(session["controller"]) !== "")
      .filter(([state, session]) => {
        const holder = text(session["controller"]);
        const held = list(statusOf(state)["holds"]).some((hold) => hold["holder"] === holder);
        const connected = agentsOf(state).some((agent) => agent["connected"] === true && (agent["holder"] === holder || agent["label"] === holder));
        return !held || !connected;
      })
      .map(([state, session]) => `${state.name}: ${text(session["sessionId"])} in use by ${text(session["controller"])}, with no such hold or agent in Access`);
    expect(unheld).toEqual([]);
  });

  it("draws a stop as the broker answers it: every hold released, what lasted paused, and the stop in Recent", () => {
    const stopped = SEE_STATES.filter((state) => raw(statusOf(state)["stop"])["global"] === true || statusOf(state)["stopped"] === true);
    expect(stopped.length, "no state draws a stop").toBeGreaterThan(0);
    const wrong: string[] = [];
    for (const state of stopped) {
      const status = statusOf(state);
      if (status["stopped"] !== true) wrong.push(`${state.name}: not stopped`);
      for (const hold of list(status["holds"])) wrong.push(`${state.name}: still holds ${text(hold["target"])}`);
      for (const grant of list(status["grants"])) {
        const lasts = grant["origin"] === "launch" || raw(grant["lifetime"])["kind"] === "always" || (text(grant["effect"]) !== "" && grant["effect"] !== "allow");
        if (!lasts) wrong.push(`${state.name}: still lists ${text(grant["id"])}, which a stop takes back`);
      }
      if (!list(status["recent"]).some((entry) => raw(entry["detail"])["event"] === "access.stopped")) wrong.push(`${state.name}: Recent does not have the stop`);
    }
    expect(wrong).toEqual([]);
  });

  it("draws no story without a flow file to declare it", () => {
    const wrong = SEE_STATES.filter((state) => list(raw(state.responses.project)["flows"]).length === 0 && raw(state.responses.project)["flows"] !== undefined)
      .filter((state) => list(raw(state.responses.project)["stories"]).length > 0 || list(raw(state.responses.plan)["stories"]).length > 0)
      .map((state) => `${state.name}: no flow file, and ${list(raw(state.responses.project)["stories"]).length} stories`);
    expect(wrong).toEqual([]);
  });

  it("names, in the window's top bar, the project its screens show, and the project's own address as it is written", () => {
    const opened = /project: "([^"]+)", adopted/.exec(bridgeScript())?.[1];
    const project = raw(SEE_STATES.find((state) => state.name === "settings")!.responses.project);
    expect(opened, "the bridge names no project").toBeDefined();
    expect(basename(opened!)).toBe(basename(text(project["root"])));
    expect(text(raw(raw(project["config"])["app"])["baseUrl"])).toMatch(/^https?:\/\/[^/\s]+:\d+(?:\/|$)/);
  });
});
