/**
 * A sentence with the commands in it drawn as commands (W2U-17, EX-04).
 *
 * Yam's sentences mark a command a person may type as a document does — "No
 * runs yet. `yam run` writes one." — because the same sentence is read in the
 * app, in the terminal and by an agent, and each draws a command its own way.
 * Drawn as written, the marks were on the screen: Runs, Bindings, Flows, Agents
 * and the status line showed the backticks around `yam run`, `yam record` and
 * `yam tool serve`. Here each marked command is a `<code>` that says it is one
 * (`data-command`, which the words check reads as a command), and the marks are
 * gone. A mark with no partner is left as it is, so the words check finds it.
 */
import type { ReactNode } from "react";

/** A sentence with each command it marks `like this` drawn as a command, and the marks gone (W2U-17). */
export function withCommands(text: string): ReactNode {
  const parts = text.split(/`([^`\n]+)`/g);
  if (parts.length === 1) return text;
  return (
    <>
      {parts.map((part, at) =>
        at % 2 === 1 ? (
          <code key={at} className="sv-mono" data-command="true">
            {part}
          </code>
        ) : (
          part
        ),
      )}
    </>
  );
}
