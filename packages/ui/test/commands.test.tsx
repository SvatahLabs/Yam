/**
 * A command in a sentence is drawn as a command, never with its marks (W2U-17).
 *
 * Yam's sentences mark a command as a document does — "No runs yet. `yam run`
 * writes one." — and the app drew the marks: Runs, Bindings, Flows, Agents and
 * the status line showed the backticks. The status line and a table's zero
 * state are where those sentences arrive as text, so they are drawn here.
 */
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { StatusLine, Table, withCommands } from "../src/index.js";

afterEach(cleanup);

describe("a command in a sentence (W2U-17)", () => {
  it("is a code element that says it is a command, and the marks are gone", () => {
    const { container } = render(<p>{withCommands("No runs yet. `yam run` writes one.")}</p>);
    expect(container.textContent).toBe("No runs yet. yam run writes one.");
    const command = container.querySelector("code[data-command]");
    expect(command?.textContent).toBe("yam run");
  });

  it("leaves a sentence with no command as it is, and a mark with no partner for the words check", () => {
    expect(withCommands("Nothing is waiting for you.")).toBe("Nothing is waiting for you.");
    const { container } = render(<p>{withCommands("it`s")}</p>);
    expect(container.textContent).toBe("it`s");
    expect(container.querySelector("code")).toBeNull();
  });

  it("is drawn as one on the status line and in a table with no rows", () => {
    const { container } = render(
      <>
        <StatusLine id="status-context" label="Status" message="`yam tool serve` exposes them over MCP" />
        <Table id="runs-table" label="Runs" rows={[]} rowKey={() => ""} columns={[]} empty="No runs yet. `yam run` writes one." />
      </>,
    );
    expect(container.textContent).not.toContain("`");
    expect([...container.querySelectorAll("code[data-command]")].map((one) => one.textContent)).toEqual(["yam tool serve", "yam run"]);
  });
  // W5-1419 (the wave 5 re-verify, rg): `yam tool serve --expose` broke between its two hyphens at 1280x800, and a person copying it from the screen got it wrong.
  it("breaks a command only between its words, never at a hyphen, and copies as written", () => {
    const { container } = render(<p>{withCommands("Run `yam tool serve --expose` to choose.")}</p>);
    const code = container.querySelector("code[data-command]")!;
    expect(code.textContent).toBe("yam tool serve --expose");
    const words = [...code.querySelectorAll("span")];
    expect(words.map((one) => one.textContent)).toEqual(["yam", "tool", "serve", "--expose"]);
    for (const one of words) expect((one as HTMLElement).style.whiteSpace).toBe("nowrap");
  });
});
