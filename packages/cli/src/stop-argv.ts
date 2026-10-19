/**
 * Whether a command line is a plain `yam stop`, read without the argument
 * parser (W3B-82): the executable asks this before it loads anything, so a
 * stop does not wait for the command table and every adapter to load.
 *
 * Plain means `stop` and only the options it takes — `--agent <name>`,
 * `--registry <dir>` and `--json`, each once, as `parseArgs` would read them.
 * Anything else (`--help`, an option given twice, a word after an option) is
 * answered by the whole command line, as before, so this needs to read only
 * what it is sure of.
 */
export interface PlainStop {
  readonly agent?: string;
  readonly registry?: string;
  readonly json: boolean;
}

export function plainStop(argv: readonly string[]): PlainStop | undefined {
  if (argv[0] !== "stop") return undefined;
  const values: { agent?: string; registry?: string } = {};
  let json = false;
  for (let i = 1; i < argv.length; i += 1) {
    const arg = argv[i]!;
    const eq = arg.indexOf("=");
    const name = eq >= 0 ? arg.slice(0, eq) : arg;
    const next = argv[i + 1];
    if (name === "--json") {
      // A bare flag only: `--json false` and `--json=…` are the parser's to read.
      if (json || eq >= 0 || (next !== undefined && !next.startsWith("--"))) return undefined;
      json = true;
      continue;
    }
    if (name !== "--agent" && name !== "--registry") return undefined;
    const key = name.slice(2) as "agent" | "registry";
    if (values[key] !== undefined) return undefined;
    if (eq >= 0) {
      values[key] = arg.slice(eq + 1);
      continue;
    }
    // `--agent` with no value is a flag to the parser, which the stop does not read as a name.
    if (next === undefined || next.startsWith("--")) return undefined;
    values[key] = next;
    i += 1;
  }
  return { ...values, json };
}
