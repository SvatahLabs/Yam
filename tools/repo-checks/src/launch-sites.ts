/**
 * Where a harness starts something of Yam's, and what it hands it (W2U-40).
 *
 * W2-10's check asked whether a harness's *file* named a broker of its own
 * anywhere, and a file can name one in one place and start the app in another
 * without it. With the hand-off taken out of yam-on-yam's `launch.mjs`, every
 * check still passed, because W2-18 had put `YAM_BROKER_STATE_DIR` into the
 * same file for another purpose. Its list of harnesses was written by hand,
 * too, and five launchers that started the packaged app on the person's own
 * profile and broker were not on it.
 *
 * So this reads the source one call at a time, with TypeScript's own parser,
 * and finds every place that starts something of Yam's:
 *
 * - the packaged app through LaunchServices, `open … -a`;
 * - the packaged app's executable, or the development Electron, spawned;
 * - the MCP server, through the SDK's stdio transport (`mcp`), or spawned,
 *   which inherits this process's environment as the command line does and is
 *   held as one;
 * - the command line, run by Node, with the subcommand it is given;
 * - a project configuration a harness writes for `yam` to launch the app from.
 *
 * For each it collects what that call hands the program it starts: its
 * arguments and options, and what they were built from — a variable's
 * initialiser, the `push`es onto an array, and the `for … of` a push sits in.
 * A check can then ask of *that call* whether it carries a profile and a broker
 * of its own, and a mention somewhere else in the file answers nothing.
 *
 * A subcommand is read where it is spelled, through an array spread into the
 * arguments and through a helper's parameter to the calls of that helper in the
 * same file — `const yam = (...argv) => spawnSync(process.execPath, [CLI,
 * ...argv])` is how most harnesses here run `yam`. What the source does not
 * spell (a command taken from a document at run time, a value built
 * elsewhere) is reported as unknown, and the check decides what that means.
 */
import { readFileSync } from "node:fs";
import ts from "typescript";

/** What a launch starts. */
export type LaunchKind = "open" | "executable" | "electron" | "mcp" | "cli" | "config";

export interface LaunchSite {
  readonly kind: LaunchKind;
  /** The call's line, from 1. */
  readonly line: number;
  /** What it starts, in words, for a failure message. */
  readonly what: string;
  /** The text of everything the call hands what it starts. */
  readonly handed: string;
  /** The text of the `env` the call gives it, when it gives one. */
  readonly env: string | undefined;
  /**
   * The command line's subcommands this call can run, one list of words per
   * way it is reached (`["surface", "connect"]`, `["serve"]`), and `undefined`
   * for a way the source does not spell. Only for `cli`.
   */
  readonly subcommands: readonly (readonly string[] | undefined)[];
  /**
   * Whether the run chose a broker of its own before this call: a call to
   * `suiteBroker()` or `ownBroker()` in a statement before it, in the call's
   * own function or in one around it, or at the top of the module.
   */
  readonly chosen: boolean;
}

/** The calls that start a program. */
const SPAWNERS = new Set(["spawn", "spawnSync", "execFile", "execFileSync"]);

/** The calls that choose a broker of the run's own, for everything that inherits it. */
const CHOOSERS = new Set(["suiteBroker", "ownBroker"]);

/** The packaged app's executable, by how a harness builds its path. */
const APP_EXECUTABLE = /"MacOS"|Yam\.exe|Yam-(?:darwin|linux|win32)|packagedApp\(/;

/** The development Electron's command line. */
const ELECTRON_CLI = /"electron",\s*"cli\.js"|electron\/cli\.js/;

/** The command line's entry, by its path. */
const CLI_PATH = /"cli",\s*"dist",\s*"bin\.js"|cli\/dist\/bin\.js/;

/** The MCP server's entry, by its path. */
const MCP_PATH = /"mcp",\s*"dist",\s*"bin\.js"|mcp\/dist\/bin\.js/;

/** The names harnesses give the command line's path when it comes from another module. */
const CLI_NAMES = new Set(["cli", "CLI", "BIN"]);

/** How many words of a subcommand matter: `surface connect`, `access status`. */
const WORDS = 2;

function parse(path: string): ts.SourceFile {
  const kind = /\.m?ts$/.test(path) ? ts.ScriptKind.TS : ts.ScriptKind.JS;
  return ts.createSourceFile(path, readFileSync(path, "utf8"), ts.ScriptTarget.Latest, true, kind);
}

/** The name a call is made by: `spawn(…)` and `child_process.spawn(…)` alike. */
function calleeName(call: ts.CallExpression): string | undefined {
  const callee = call.expression;
  if (ts.isIdentifier(callee)) return callee.text;
  if (ts.isPropertyAccessExpression(callee)) return callee.name.text;
  return undefined;
}

/** The statements of a node that holds them directly. */
function statementsOf(node: ts.Node): readonly ts.Statement[] | undefined {
  if (ts.isSourceFile(node) || ts.isBlock(node) || ts.isModuleBlock(node)) return node.statements;
  if (ts.isCaseClause(node) || ts.isDefaultClause(node)) return node.statements;
  return undefined;
}

/** The `const`/`let` that declares a name, in the nearest scope around a use of it. */
function declarationOf(use: ts.Identifier): { declaration: ts.VariableDeclaration; scope: ts.Node } | undefined {
  for (let scope: ts.Node | undefined = use.parent; scope !== undefined; scope = scope.parent) {
    for (const statement of statementsOf(scope) ?? []) {
      if (!ts.isVariableStatement(statement)) continue;
      for (const declaration of statement.declarationList.declarations) {
        if (ts.isIdentifier(declaration.name) && declaration.name.text === use.text) return { declaration, scope };
      }
    }
  }
  return undefined;
}

/** The function a name is a parameter of, and where in its list, when it is one. */
function parameterOf(use: ts.Identifier): { fn: ts.SignatureDeclaration; index: number; rest: boolean } | undefined {
  for (let up: ts.Node | undefined = use.parent; up !== undefined; up = up.parent) {
    if (!ts.isFunctionLike(up)) continue;
    const index = up.parameters.findIndex((one) => ts.isIdentifier(one.name) && one.name.text === use.text);
    if (index >= 0) return { fn: up, index, rest: up.parameters[index]!.dotDotDotToken !== undefined };
  }
  return undefined;
}

/** The name a function is called by in its file: its own, or the `const` it is assigned to. */
function nameOfFunction(fn: ts.SignatureDeclaration): string | undefined {
  if ((ts.isFunctionDeclaration(fn) || ts.isFunctionExpression(fn)) && fn.name !== undefined) return fn.name.text;
  const parent = fn.parent;
  if (parent !== undefined && ts.isVariableDeclaration(parent) && ts.isIdentifier(parent.name)) return parent.name.text;
  return undefined;
}

/** Every node under one, the node included. */
function descendants(node: ts.Node): ts.Node[] {
  const out: ts.Node[] = [node];
  const visit = (one: ts.Node): void => {
    ts.forEachChild(one, (child) => {
      out.push(child);
      visit(child);
    });
  };
  visit(node);
  return out;
}

/** The identifiers a node uses as values: not property names, not object keys. */
function usedNames(node: ts.Node): ts.Identifier[] {
  return descendants(node).filter(
    (one): one is ts.Identifier =>
      ts.isIdentifier(one) &&
      !(ts.isPropertyAccessExpression(one.parent) && one.parent.name === one) &&
      !(ts.isPropertyAssignment(one.parent) && one.parent.name === one),
  );
}

/**
 * The text of a node and of what it was built from, two steps deep: each name
 * it uses resolved to its initialiser, the `push`es onto it in its scope, and
 * the iterable of the `for … of` each push is made in.
 */
function builtFrom(node: ts.Node, depth = 0, seen = new Set<ts.Node>()): string {
  const parts = [node.getText()];
  if (depth >= 2) return parts.join("\n");
  for (const name of usedNames(node)) {
    const found = declarationOf(name);
    if (found === undefined || seen.has(found.declaration)) continue;
    seen.add(found.declaration);
    if (found.declaration.initializer !== undefined) parts.push(builtFrom(found.declaration.initializer, depth + 1, seen));
    for (const one of descendants(found.scope)) {
      if (!ts.isCallExpression(one) || !ts.isPropertyAccessExpression(one.expression)) continue;
      const target = one.expression.expression;
      if (one.expression.name.text !== "push" || !ts.isIdentifier(target) || target.text !== name.text) continue;
      parts.push(builtFrom(one, depth + 1, seen));
      for (let up: ts.Node | undefined = one.parent; up !== undefined && up !== found.scope; up = up.parent) {
        if (ts.isForOfStatement(up)) parts.push(builtFrom(up.expression, depth + 1, seen));
      }
    }
  }
  return parts.join("\n");
}

/** A call to `suiteBroker()` or `ownBroker()` anywhere in a statement, outside any function it declares. */
function choosesIn(statement: ts.Node): boolean {
  let found = false;
  const visit = (one: ts.Node): void => {
    if (found) return;
    if (ts.isFunctionLike(one)) return;
    if (ts.isCallExpression(one) && CHOOSERS.has(calleeName(one) ?? "")) {
      found = true;
      return;
    }
    ts.forEachChild(one, visit);
  };
  visit(statement);
  return found;
}

/** Whether a broker of the run's own was chosen in a statement before this node, in a scope around it. */
function chosenBefore(node: ts.Node): boolean {
  let inner: ts.Node = node;
  for (let scope: ts.Node | undefined = node.parent; scope !== undefined; inner = scope, scope = scope.parent) {
    for (const statement of statementsOf(scope) ?? []) {
      if (statement.pos >= inner.pos) break;
      if (choosesIn(statement)) return true;
    }
  }
  return false;
}

/** The `env` property of an options object literal, when it has one. */
function envOf(options: ts.Expression | undefined): ts.Node | undefined {
  if (options === undefined || !ts.isObjectLiteralExpression(options)) return undefined;
  return options.properties.find(
    (one) => (ts.isPropertyAssignment(one) || ts.isShorthandPropertyAssignment(one)) && ts.isIdentifier(one.name) && one.name.text === "env",
  );
}

/** Whether an expression is a path a pattern recognises: spelled, built, or named. */
function isPath(element: ts.Expression, pattern: RegExp, names: ReadonlySet<string>): boolean {
  if (ts.isStringLiteralLike(element)) return pattern.test(element.text);
  if (ts.isIdentifier(element)) {
    const initializer = declarationOf(element)?.declaration.initializer;
    // A name from another module is known by what harnesses call it.
    return initializer === undefined ? names.has(element.text) : pattern.test(builtFrom(initializer));
  }
  if (ts.isCallExpression(element)) return pattern.test(element.getText());
  return false;
}

/** Whether an expression is Node itself: `process.execPath`, or `"node"`. */
function isNode(expression: ts.Expression | undefined): boolean {
  if (expression === undefined) return false;
  if (ts.isStringLiteralLike(expression)) return expression.text === "node";
  return expression.getText() === "process.execPath";
}

/** The elements of an array argument, through the variable it was declared in. */
function elementsOf(argument: ts.Expression | undefined): readonly ts.Expression[] {
  if (argument === undefined) return [];
  if (ts.isArrayLiteralExpression(argument)) return argument.elements;
  if (ts.isIdentifier(argument)) {
    const initializer = declarationOf(argument)?.declaration.initializer;
    if (initializer !== undefined && ts.isArrayLiteralExpression(initializer)) return initializer.elements;
  }
  return [];
}

/**
 * The words a list of arguments can begin with, one list per way it is
 * reached; `undefined` where the source does not spell them, and an empty list
 * for `yam` with no arguments at all.
 */
function wordsOf(elements: readonly ts.Expression[], depth = 0): (string[] | undefined)[] {
  let ways: (string[] | undefined)[] = [[]];
  for (const element of elements) {
    if (ways.every((one) => one === undefined || one.length >= WORDS)) break;
    const next = alternativesOf(element, depth);
    if (next === "stop") break;
    ways = ways.flatMap((way) =>
      way === undefined || way.length >= WORDS ? [way] : next.map((more) => (more === undefined ? (way.length === 0 ? undefined : way) : [...way, ...more].slice(0, WORDS))),
    );
    if (next.some((more) => more === undefined)) break;
  }
  return ways;
}

/**
 * The values a row's property takes over a table it is read from:
 * `for (const check of checks) offline(check.args)`, where `checks` is an
 * array of object literals, is each one's `args`.
 */
function columnOf(access: ts.PropertyAccessExpression): ts.Expression[] | undefined {
  if (!ts.isIdentifier(access.expression)) return undefined;
  const row = access.expression.text;
  for (let up: ts.Node | undefined = access.parent; up !== undefined; up = up.parent) {
    if (!ts.isForOfStatement(up) || !ts.isVariableDeclarationList(up.initializer)) continue;
    const declared = up.initializer.declarations[0]?.name;
    if (declared === undefined || !ts.isIdentifier(declared) || declared.text !== row) continue;
    const table = ts.isIdentifier(up.expression) ? declarationOf(up.expression)?.declaration.initializer : up.expression;
    if (table === undefined || !ts.isArrayLiteralExpression(table)) return undefined;
    return table.elements.flatMap((one) => {
      if (!ts.isObjectLiteralExpression(one)) return [];
      const property = one.properties.find((each) => ts.isPropertyAssignment(each) && ts.isIdentifier(each.name) && each.name.text === access.name.text);
      return property !== undefined && ts.isPropertyAssignment(property) ? [property.initializer] : [];
    });
  }
  return undefined;
}

/** What one argument contributes to a subcommand: words, ways it is reached, or the end of the words. */
function alternativesOf(element: ts.Expression, depth: number): (string[] | undefined)[] | "stop" {
  if (ts.isStringLiteralLike(element)) return [[element.text]];
  const name = ts.isSpreadElement(element) && ts.isIdentifier(element.expression) ? element.expression : ts.isIdentifier(element) ? element : undefined;
  if (name === undefined) return ts.isSpreadElement(element) ? [undefined] : "stop";
  const declared = declarationOf(name)?.declaration.initializer;
  if (declared !== undefined) {
    if (ts.isArrayLiteralExpression(declared) && ts.isSpreadElement(element)) return wordsOf(declared.elements, depth + 1);
    if (ts.isStringLiteralLike(declared)) return [[declared.text]];
    return ts.isSpreadElement(element) ? [undefined] : "stop";
  }
  const parameter = parameterOf(name);
  const fn = parameter === undefined ? undefined : nameOfFunction(parameter.fn);
  if (parameter === undefined || fn === undefined || depth > 1) return [undefined];
  // A helper's parameter: what the helper's callers in this file pass it.
  const calls = descendants(name.getSourceFile()).filter(
    (one): one is ts.CallExpression => ts.isCallExpression(one) && ts.isIdentifier(one.expression) && one.expression.text === fn,
  );
  if (calls.length === 0) return [undefined];
  return calls.flatMap((call) => {
    if (parameter.rest) return wordsOf(call.arguments.slice(parameter.index), depth + 1);
    const given = call.arguments[parameter.index];
    if (given === undefined) return [undefined];
    if (ts.isArrayLiteralExpression(given)) return wordsOf(given.elements, depth + 1);
    const column = ts.isPropertyAccessExpression(given) ? columnOf(given) : undefined;
    if (column !== undefined) return column.flatMap((one) => (ts.isArrayLiteralExpression(one) ? wordsOf(one.elements, depth + 1) : [undefined]));
    return wordsOf([given], depth + 1);
  });
}

/** Every launch in one file. */
export function launchSites(path: string): LaunchSite[] {
  const source = parse(path);
  const sites: LaunchSite[] = [];
  const add = (
    node: ts.Node,
    kind: LaunchKind,
    what: string,
    handed: string,
    env: ts.Node | undefined,
    subcommands: readonly (readonly string[] | undefined)[] = [],
  ): void => {
    sites.push({
      kind,
      line: source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1,
      what,
      handed,
      env: env === undefined ? undefined : builtFrom(env),
      subcommands,
      chosen: chosenBefore(node),
    });
  };

  for (const node of descendants(source)) {
    if (ts.isNewExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === "StdioClientTransport") {
      const options = node.arguments?.[0];
      add(node, "mcp", "the MCP server, through the SDK's stdio transport", options === undefined ? "" : builtFrom(options), envOf(options));
      continue;
    }
    if (!ts.isCallExpression(node)) continue;
    const called = calleeName(node);

    // A project configuration written for `yam` to start the packaged app from (`app.launch.bundle`).
    if (called === "writeFileSync" && /yam\.config\.yaml/.test(node.arguments[0]?.getText() ?? "")) {
      const content = node.arguments[1];
      const written = content === undefined ? "" : builtFrom(content);
      if (/\bbundle\b/.test(written)) add(node, "config", "the packaged app, from a project configuration it writes", written, undefined);
      continue;
    }

    if (!SPAWNERS.has(called ?? "")) continue;
    const [program, argv, options] = node.arguments;
    if (program === undefined) continue;
    const handed = [argv, options].filter((one): one is ts.Expression => one !== undefined).map((one) => builtFrom(one)).join("\n");

    if (ts.isStringLiteralLike(program) && program.text === "open") {
      // `open` with an application is a launch; `open <url>` is not.
      if (/"-a"/.test(handed)) add(node, "open", "the packaged app, through `open -a`", handed, undefined);
      continue;
    }
    if (ts.isIdentifier(program) && APP_EXECUTABLE.test(builtFrom(program))) {
      add(node, "executable", `the packaged app's executable (\`${program.text}\`)`, handed, envOf(options));
      continue;
    }
    const elements = elementsOf(argv);
    if (isNode(program) && elements[0] !== undefined && ELECTRON_CLI.test(builtFrom(elements[0]))) {
      add(node, "electron", "the development Electron", handed, envOf(options));
      continue;
    }
    // `node <entry> …`, or a wrapper that runs `… node <entry> …`.
    const at = elements.findIndex(
      (one, index) => (index === 0 ? isNode(program) : isNode(elements[index - 1])) && (isPath(one, CLI_PATH, CLI_NAMES) || isPath(one, MCP_PATH, new Set(["MCP_SERVER"]))),
    );
    if (at < 0) continue;
    if (isPath(elements[at]!, MCP_PATH, new Set(["MCP_SERVER"]))) {
      // Spawned, it inherits this process's environment as the command line does, so it is held as one.
      add(node, "cli", "the MCP server, spawned", handed, envOf(options), [["mcp"]]);
      continue;
    }
    const subcommands = wordsOf(elements.slice(at + 1));
    const spelled = [
      ...new Set(subcommands.map((one) => (one === undefined ? "(a subcommand the source does not spell)" : ["yam", ...one].join(" ")))),
    ];
    add(node, "cli", spelled.join(" | "), handed, envOf(options), subcommands);
  }
  return sites;
}
