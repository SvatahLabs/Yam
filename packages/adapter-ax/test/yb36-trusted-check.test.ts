/**
 * YB-36: on macOS 27 the Accessibility check crashed osascript about every
 * 40 s (`CFGetTypeID` at 0x8, under `AXIsProcessTrustedWithOptions`): the
 * bridge gives `$.kAXTrustedCheckOptionPrompt` as a function, not a string,
 * so the options' key was not the prompt's. The quiet check now asks
 * `AXIsProcessTrusted`, which takes no options; the prompting one names the
 * key by its own string. The prompting script is never run here: it would put
 * macOS's prompt in front of the person.
 */
import { describe, expect, it } from "vitest";
import { execFile } from "node:child_process";
import { accessibilityGranted, requestAccessibility, type GrantRunner } from "../src/grant.js";

/** Every script the grant calls hand osascript, with Python's answer refused, so osascript is asked. */
async function scripts(call: (runner: GrantRunner) => Promise<unknown>): Promise<string[]> {
  const seen: string[] = [];
  await call({
    run: (command, args) => {
      if (command === "osascript") seen.push(args[args.length - 1] ?? "");
      return command.endsWith("python3") ? { status: 1, stdout: "" } : { status: 0, stdout: "true" };
    },
  });
  return seen;
}

describe("the Accessibility check on macOS 27 (YB-36)", () => {
  it("never keys the options by the constant the bridge does not give as a string", async () => {
    const quiet = await scripts((runner) => accessibilityGranted({ platform: "darwin", runner }));
    const asking = await scripts((runner) => requestAccessibility({ platform: "darwin", runner }));
    expect(quiet.length).toBe(1);
    expect(asking.length).toBe(1);
    for (const one of [...quiet, ...asking]) expect(one).not.toContain("$.kAXTrustedCheckOptionPrompt");
    expect(quiet[0]).toContain("ObjC.bindFunction('AXIsProcessTrusted', ['bool', []])");
    expect(asking[0]).toContain("$('AXTrustedCheckOptionPrompt')");
    expect(asking[0]).toContain("numberWithBool(true)");
  });

  it.runIf(process.platform === "darwin")("answers true or false through osascript, without crashing, and shows nothing", async () => {
    const real: GrantRunner = {
      run: (command, args) => {
        if (command.endsWith("python3")) return { status: 1, stdout: "" };
        expect(args.join(" ")).not.toContain("WithOptions");
        return new Promise((done) => {
          execFile("/usr/bin/osascript", [...args], { encoding: "utf8", timeout: 20_000 }, (error, stdout) => {
            const failed = error as (NodeJS.ErrnoException & { code?: number | string; signal?: string }) | null;
            done({ status: failed === null ? 0 : typeof failed.code === "number" ? failed.code : null, stdout });
          });
        });
      },
    };
    const said = await accessibilityGranted({ platform: "darwin", runner: real });
    expect(typeof said).toBe("boolean");
  });
});
