/**
 * A flow whose stories need inputs runs from the command line (YB-24, option
 * C; the owner, 2026-11-26, (j); release-0.2.2.md §3).
 *
 * Yam's window has no way to give a story's inputs yet. Run and Bind targets
 * were offered on such a flow anyway: Run refused in the service's API words,
 * and Bind targets failed with the runtime's "Pass it with --input", which a
 * person who pressed a button cannot do, under Record's "Check that the
 * application is running…", which had nothing to do with it. Now Run, Run
 * story and Bind targets are drawn unavailable on it, and say why in one
 * sentence: who needs which inputs, that the window cannot give them yet, and
 * the command that can. A run the service refuses for them, and a bind that
 * fails for one, say the same.
 *
 * The fixture project's `flows/booking-workflow.flow`: “Book a slot” needs
 * `location` (its `date` has a default), “Pay for a slot” needs `card`.
 *
 * Shown failing on 063e0fa5: Flows read no inputs, Run and Bind targets were
 * available, the 400 was thrown as it came, and the bind failure said "Pass it
 * with --input" and "Check that the application is running".
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { actionById, applyRecordEvent, fakeService as bareService, inputsSentence, missingInputOfMessage, neededInputs, screenById, type FakeResponses, type RecordView, type ScreenService } from "../src/index.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const FIXTURES = JSON.parse(readFileSync(join(HERE, "fixtures", "fixtures-project.json"), "utf8")) as FakeResponses;
const fakeService = () => bareService(FIXTURES);

const FILE = "flows/booking-workflow.flow";
const RUN = "“Book a slot” and “Pay for a slot” need inputs that Yam's window cannot give yet: location, card. Run them from the command line, with --input for each: yam run --flow flows/booking-workflow.flow --input location=… --input card=…";
const BIND = "“Book a slot” and “Pay for a slot” need inputs that Yam's window cannot give yet: location, card. Bind their targets from the command line, with --input for each: yam record --flow flows/booking-workflow.flow --input location=… --input card=…";

async function flows(params: Record<string, string>) {
  return screenById("flows").load(fakeService(), params);
}

describe("Flows on a flow whose stories need inputs (YB-24)", () => {
  it("reads which stories of the open file need which inputs, leaving out those with a default", async () => {
    expect(neededInputs((FIXTURES.project as { stories: never }).stories, FILE)).toEqual([
      { story: "Book a slot", names: ["location"] },
      { story: "Pay for a slot", names: ["card"] },
    ]);
    expect(((await flows({ file: FILE })) as { inputs?: unknown }).inputs).toEqual([
      { story: "Book a slot", names: ["location"] },
      { story: "Pay for a slot", names: ["card"] },
    ]);
    expect(((await flows({ file: "flows/execution.flow" })) as { inputs?: unknown }).inputs).toBeUndefined();
  });

  it("draws Run and Bind targets unavailable, and says the command line runs it, with an --input for each", async () => {
    const state = await flows({ file: FILE });
    for (const [id, words] of [["run.flow", RUN], ["record.start", BIND]] as const) {
      const action = actionById(id)!;
      expect(action.availableWhen(state), id).toBe(false);
      expect(action.unavailable?.(state), id).toBe(words);
    }
  });

  it("draws Run story unavailable while the chosen story needs an input, and not for one that needs none", async () => {
    const chosen = await flows({ file: FILE, story: "Pay for a slot" });
    expect(actionById("run.story")!.availableWhen(chosen)).toBe(false);
    expect(actionById("run.story")!.unavailable?.(chosen)).toBe(
      "“Pay for a slot” needs an input that Yam's window cannot give yet: card. Run it from the command line, with --input: yam run --story \"Pay for a slot\" --input card=…",
    );
    const other = await flows({ file: "flows/natural_language_login.flow", story: "Logout with natural language format" });
    expect(actionById("run.story")!.availableWhen(other)).toBe(true);
    expect(actionById("run.story")!.unavailable?.(other)).toBeUndefined();
  });

  it("leaves Run and Bind targets as they were on a flow that needs no input", async () => {
    const state = await flows({ file: "flows/execution.flow" });
    expect(actionById("run.flow")!.availableWhen(state)).toBe(true);
    expect(actionById("record.start")!.availableWhen(state)).toBe(true);
    expect(actionById("run.flow")!.unavailable?.(state)).toBeUndefined();
  });
});

describe("a run the service refuses for inputs (YB-24)", () => {
  const refusing = (): ScreenService => {
    const service = fakeService();
    return {
      ...service,
      postRun: async () => {
        throw Object.assign(new Error("POST /run answered 400"), {
          status: 400,
          body: JSON.stringify({
            error: "missing-inputs",
            missing: [{ story: "Book a slot", name: "location" }, { story: "Pay for a slot", name: "card" }],
            message: "Every story's signature is in GET /project.",
          }),
        });
      },
    } as ScreenService;
  };

  it("says it as Flows says it, not in the service's words", async () => {
    for (const id of ["run.flow", "run.again"]) {
      const outcome = await actionById(id)!.run(refusing(), { file: FILE });
      expect(outcome.ok, id).toBe(false);
      expect(outcome.message, id).toBe(RUN);
      expect(outcome.message).not.toMatch(/GET \/project/);
    }
  });

  it("throws any other failure on, as it did", async () => {
    const service = { ...fakeService(), postRun: async () => Promise.reject(Object.assign(new Error("boom"), { status: 500, body: "{}" })) } as ScreenService;
    await expect(actionById("run.flow")!.run(service, { file: FILE })).rejects.toThrow("boom");
  });
});

describe("a bind that fails for an input (YB-24)", () => {
  const MESSAGE = '"Book a slot" needs an input "location" and none was supplied. Pass it with --input, or give it a default in the signature.';
  const binding = { sessionId: "rec-1", steps: [], file: FILE } as unknown as RecordView;

  it("says who needs which input and the command that binds it, with no CLI advice out of context and no check of the application", () => {
    const state = applyRecordEvent(binding, { kind: "record.failed", sessionId: "rec-1", said: "Binding targets failed, so nothing was written.", message: MESSAGE });
    const panel = [state.endedSaid, state.failure?.message, state.failure?.advice].filter(Boolean).join(" ");
    expect(state.failure?.message).toBe(
      "“Book a slot” needs an input that Yam's window cannot give yet: location. Bind its targets from the command line, with --input: yam record --flow flows/booking-workflow.flow --input location=…",
    );
    expect(state.failure?.advice).toBe("Bind its targets from the command line.");
    expect(panel).not.toMatch(/Pass it with --input|give it a default|Check that the application/);
    expect(panel.match(/nothing was written|no target was saved/gi)).toHaveLength(1);
  });

  it("says no target was saved where how it ended did not", () => {
    const state = applyRecordEvent(binding, { kind: "record.failed", sessionId: "rec-1", message: MESSAGE });
    expect(state.failure?.advice).toBe("No target was saved.");
  });

  it("reads the runtime's words alone, and leaves any other failure to the advice it had", () => {
    expect(missingInputOfMessage(MESSAGE)).toEqual({ story: "Book a slot", names: ["location"] });
    expect(missingInputOfMessage("The page did not load.")).toBeUndefined();
    const other = applyRecordEvent(binding, { kind: "record.failed", sessionId: "rec-1", message: "The page did not load." });
    expect(other.failure?.advice).toMatch(/Check that the application is running/);
  });
});

describe("the sentence (YB-24)", () => {
  it("quotes a story name a shell would split, and names a story when it has no file", () => {
    expect(inputsSentence([{ story: "Sign in", names: ["username", "password"] }], { verb: "run" })).toBe(
      "“Sign in” needs inputs that Yam's window cannot give yet: username, password. Run it from the command line, with --input for each: yam run --story \"Sign in\" --input username=… --input password=…",
    );
  });
});
