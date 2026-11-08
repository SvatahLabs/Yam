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
  return marked(text, true);
}

/**
 * A sentence with what it marks `like this` drawn as code, and the marks gone
 * (W2U-81): what the project's check says of a person's file — "api/orders.yaml
 * at `headers`: Expected object, received array" — marks a key or a value in
 * that file, not a command to type, so it is code without `data-command`.
 */
export function withCode(text: string): ReactNode {
  return marked(text, false);
}

/**
 * A sentence with its marks gone and nothing drawn as code (W5-213): what an
 * attribute holds — a reason read after a row's name, a hover — where no
 * element can be drawn, and a person would otherwise read the backticks.
 */
export function unmarked(text: string): string {
  return text.replace(/`([^`\n]+)`/g, "$1");
}

/**
 * A command broken only between its words (W5-1419): Chromium broke
 * `yam tool serve --expose` after its first hyphen, and a person copying it
 * from the screen typed "- -expose". Each word is kept whole; what is copied
 * is the command as written, its spaces included.
 */
function unbroken(command: string): ReactNode {
  return command.split(/( +)/).map((part, at) => (at % 2 === 1 || part === "" ? part : <span key={at} style={{ whiteSpace: "nowrap" }}>{part}</span>));
}

function marked(text: string, command: boolean): ReactNode {
  const parts = text.split(/`([^`\n]+)`/g);
  if (parts.length === 1) return text;
  return (
    <>
      {parts.map((part, at) =>
        at % 2 === 1 ? (
          <code key={at} className="sv-mono" {...(command ? { "data-command": "true" } : {})}>
            {command ? unbroken(part) : part}
          </code>
        ) : (
          part
        ),
      )}
    </>
  );
}
