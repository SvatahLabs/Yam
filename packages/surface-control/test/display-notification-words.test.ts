/**
 * A notification, in a person's words (W5-565). On macOS a banner is a window
 * of Notification Center's process, `NotificationCenter`, drawn over whatever
 * application is under it: on the macOS guest (p2c+2, run 8) an agent's moves
 * across G1Oracle passed under Yam's own banner, and the request said "move the
 * pointer over NotificationCenter" and asked to let the agent "move and click
 * your pointer in NotificationCenter" — a process's name, not what a person
 * sees there.
 *
 * The decision point says "a notification" where it names that application,
 * known by the executable's path as the OS reports it (the system's own copy,
 * on the sealed system volume) — never by a name alone. For the words only:
 * what a grant covers and what the guard checks stay the process's (design
 * §10.2).
 *
 * Since W5-571 (the owner, 2026-11-03: "B and C") Notification Center is in
 * the sensitive set as an operating system shell, with a row of its own: the
 * ask's scope and the check's target are that row's name, "Notification
 * Center", which a grant names it by; a request says its risk first, as for
 * the other shells; and a refusal does not name it, as it names no
 * application of the sensitive set (§7.3) — C's own refusal says "a
 * notification" instead (display-notification-wait.test.ts).
 */
import { describe, expect, it } from "vitest";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Principal } from "@svatah/yam-contract";
import type { InputPlan } from "@svatah/yam-surface";
import { YamIdentity, applicationCheck, batchAsks, batchChecks, batchPreview, decide, judgeApplications } from "../src/index.js";

const agent: Principal = { id: "agent-1", kind: "agent", label: "an agent", transport: "stdio" };
const yam = new YamIdentity(join(tmpdir(), "yam-display-notification-none"), () => []);
const ORACLE = { pid: 60, start: "t60", executable: "/Applications/G1Oracle.app/Contents/MacOS/G1Oracle", name: "G1Oracle", bundle: "dev.yam.g1oracle" };
const NOTIFICATIONS = {
  pid: 61,
  start: "t61",
  executable: "/System/Library/CoreServices/NotificationCenter.app/Contents/MacOS/NotificationCenter",
  name: "NotificationCenter",
  bundle: "com.apple.notificationcenterui",
};
// A program that calls itself the same, elsewhere: its name is all it shares.
const IMPOSTOR = { pid: 62, start: "t62", executable: "/Users/someone/bin/NotificationCenter", name: "NotificationCenter" };

/** p2c's sweep: moves across G1Oracle, the middle one under a banner. */
const sweep = (banner: InputPlan["applications"][number]): InputPlan => ({
  display: "primary",
  applications: [ORACLE, banner],
  events: [0, 1, 0].map((pointer, index) => ({ index, type: "move", pointer, needs: [] })),
});

describe("a notification, in a person's words (W5-565)", () => {
  it("names Notification Center's process a notification on macOS, by its executable, and keeps what a grant covers the process's", () => {
    const [oracle, banner] = judgeApplications(sweep(NOTIFICATIONS), yam, [], "darwin");
    expect(banner?.said).toBe("a notification");
    expect(banner?.name).toBe("Notification Center");
    expect(banner?.sensitive).toBe("operating system shell");
    expect(banner?.names).toEqual(expect.arrayContaining(["notificationcenter", "com.apple.notificationcenterui", "notification center"]));
    expect(banner?.executable).toBe(NOTIFICATIONS.executable);
    expect(oracle?.said).toBeUndefined();
    // A name alone is not Notification Center, nor is the same path on another platform.
    expect(judgeApplications(sweep(IMPOSTOR), yam, [], "darwin")[1]?.said).toBeUndefined();
    expect(judgeApplications(sweep(NOTIFICATIONS), yam, [], "linux")[1]?.said).toBeUndefined();
  });

  it("says a notification in the request's lines, its risk first, and names it in no refusal (W5-571)", () => {
    const plan = sweep(NOTIFICATIONS);
    const apps = judgeApplications(plan, yam, [], "darwin");
    const preview = batchPreview(plan, apps, []);
    expect(preview).toEqual([
      "Notification Center shows what your apps tell you, a message or a sign-in code, and a click or a reply there answers it.",
      "move the pointer over G1Oracle",
      "move the pointer over a notification",
      "move the pointer over G1Oracle",
    ]);
    const checks = batchChecks(plan, apps);
    expect(checks.map((one) => one.target)).toEqual(["G1Oracle", "Notification Center"]);
    const pointer = applicationCheck("input.pointer", apps[1]!, "primary");
    const said = JSON.stringify(decide(agent, pointer, { grants: [], personViewLive: false }));
    expect(said).not.toContain("NotificationCenter");
    expect(said).not.toContain("Notification Center");
  });

  it("gives each ask on a notification the words a person knows it by, beside the program it grants (W5-481)", () => {
    const plan = sweep(NOTIFICATIONS);
    const asks = batchAsks(batchChecks(plan, judgeApplications(plan, yam, [], "darwin")));
    const onBanner = asks.filter((one) => one.scope[0] === "Notification Center");
    expect(onBanner.map((one) => one.permission).sort()).toEqual(["input.keyboard", "input.pointer", "screen.view"]);
    for (const one of onBanner) expect(one.said).toBe("a notification");
    expect(asks.filter((one) => one.scope[0] === "G1Oracle").some((one) => one.said !== undefined)).toBe(false);
  });
  /*
   * What the notification is over (W5-565's rest): the plan says, by the
   * platform's hit test, the application under it at that point, and a
   * request's lines say it — "click in a notification over G1Oracle" — as a
   * person sees it there. Only in the lines: an ask grants all of
   * Notification Center, so its words stay "a notification", and a refusal
   * says the owner's words alone (W5-571's C), naming no application the
   * agent may not see (§7.3). Since C, an agent's request carries such a line
   * only when a grant names Notification Center: without one, an act on a
   * notification waits for it to go instead.
   */
  it("says what a notification is over in the request's lines, and not in its asks", () => {
    const editor = { pid: 63, start: "t63", executable: "/System/Applications/TextEdit.app/Contents/MacOS/TextEdit", name: "TextEdit" };
    const plan: InputPlan = {
      display: "primary",
      applications: [ORACLE, NOTIFICATIONS, editor],
      events: [
        { index: 0, type: "move", pointer: 1, over: { application: 1, beneath: 0 }, needs: [] },
        { index: 1, type: "click", pointer: 1, over: { application: 1, beneath: 0 }, needs: [] },
        { index: 2, type: "scroll", pointer: 1, over: { application: 1, beneath: 2 }, needs: [] },
        { index: 3, type: "click", pointer: 1, over: { application: 1, beneath: null }, needs: [] },
        { index: 4, type: "click", pointer: 0, needs: [] },
      ],
    };
    const apps = judgeApplications(plan, yam, [], "darwin");
    expect(batchPreview(plan, apps, []).slice(1)).toEqual([
      "move the pointer onto a notification over G1Oracle",
      "click in a notification over G1Oracle",
      "scroll in a notification over TextEdit",
      "click in a notification",
      "click in G1Oracle",
    ]);
    const asks = batchAsks(batchChecks(plan, apps));
    for (const one of asks.filter((ask) => ask.scope[0] === "Notification Center")) expect(one.said).toBe("a notification");
    expect(JSON.stringify(asks)).not.toContain("over");
  });
});
