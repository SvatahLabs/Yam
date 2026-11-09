/**
 * The launch-refusal fixture, extracted from the code at e5cd7c2
 * (computer-control CA-F04, design §18).
 *
 * Wave 1a moves the MCP server's launch rules into the broker, and the promise
 * is that every refusal they gave is given unchanged: the same code and the
 * same message, byte for byte, through MCP, through a command line attributed
 * to an agent, and through a raw broker call with an agent's identity. That
 * promise needs an oracle that does not move with the code it checks. This is
 * it: the rule functions are read out of `packages/mcp/src/server.ts` *as it
 * was at e5cd7c2*, compiled, and asked every case below; their answers are
 * written to `launch-refusals.json`, which the three runners compare against.
 *
 * The held-target and close refusals are templates in the tool handlers rather
 * than functions, so they are read out of the same file as strings.
 *
 * Amendments. A message the owner decided to change is changed here, never by
 * editing the JSON: each is listed in AMENDMENTS with what e5cd7c2 said, what
 * it says now, why, and the CHANGELOG.md line that tells people (design §18).
 * The extractor still reads the old text out of e5cd7c2 first, so the oracle
 * stays anchored to the code it was taken from.
 *
 *   node packages/surface-control/test/fixtures/extract-launch-refusals.mjs
 */
import { Buffer } from "node:buffer";
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const BASE = "e5cd7c2";
const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, "..", "..", "..", "..");
const require = createRequire(join(ROOT, "package.json"));
const ts = require("typescript");

const source = execFileSync("git", ["show", `${BASE}:packages/mcp/src/server.ts`], { cwd: ROOT, encoding: "utf8" });

/** The text of one top-level function, by name, from `export function` or `function` to its closing brace. */
function functionText(name) {
  const start = source.search(new RegExp(`^(export )?function ${name}\\(`, "m"));
  if (start < 0) throw new Error(`no function ${name} at ${BASE}`);
  let depth = 0;
  let opened = false;
  for (let at = source.indexOf("{", source.indexOf(")", start)); at < source.length; at += 1) {
    const char = source[at];
    if (char === "{") {
      depth += 1;
      opened = true;
    } else if (char === "}") {
      depth -= 1;
      if (opened && depth === 0) return source.slice(start, at + 1);
    }
  }
  throw new Error(`unterminated function ${name}`);
}

const names = ["urlRefusal", "urlsIn", "isLoopback", "programAllowed", "samePath", "launchRefusal"];
const module = [
  'import { isIP } from "node:net";',
  'import { basename, delimiter, dirname, resolve } from "node:path";',
  ...names.map((name) => functionText(name).replace(/^function /, "export function ")),
].join("\n\n");
const compiled = ts.transpileModule(module, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
const rules = await import(`data:text/javascript;base64,${Buffer.from(compiled).toString("base64")}`);

/** The two refusals that are templates in the handlers, not functions. */
const held = /refusal\("CONTROL_BUSY", `"\$\{held\.controller\}" holds a session on this target; ask them to hand it over\.`\)/.test(source);
const closing = /refusal\("CONTROL_BUSY", `"\$\{held\.holder\}" holds this session, so it is theirs to close\.`, session\)/.test(source);
const upload = source.includes(
  '"An agent may not put a file from this machine into a page through this server; start it " +\n              "with --allow-upload to allow it."',
);
if (!held || !closing || !upload) throw new Error(`a handler refusal moved at ${BASE}: held=${held} close=${closing} upload=${upload}`);

/**
 * The oracle's amendments, each the owner's decision.
 *
 * W4-47 (the owner, 2026-10-25, Q11 (a)): "ask them to hand it over" asked an
 * agent for what no tool can do: no tool asks another agent for anything. The
 * holder lets it go, or a person takes it back, and the agent can try again.
 *
 * W6H-D4 (the owner, 2026-11-09: Yam as an extension of the harness): starting
 * a program and driving an application need a person's permission, and a
 * refusal says who or what refused and why. The rule sentences told an agent
 * the person who configures its server allows them with --allow-program and
 * --allow-app, "none are allowed by default"; since D10 those flags allow
 * nothing until a person confirms them. An amendment of a `rule` rewrites
 * every case whose message is that rule's old sentence, its `${name}` filled
 * from the message, and lists the cases it rewrote.
 */
const AMENDMENTS = [
  {
    id: "W4-47",
    template: "heldTarget",
    was: '"${holder}" holds a session on this target; ask them to hand it over.',
    now: '"${holder}" holds a session on this target. It is theirs until they let it go or a person takes it back; try again then.',
    decided: "the owner, 2026-10-25 (wave 5 Q11 (a))",
    changelog: "CHANGELOG.md, Unreleased, Changed: an agent refused a target someone holds is no longer told to ask them to hand it over (W4-47)",
  },
  {
    id: "W6H-D4",
    rule: "program",
    was: 'An agent may not start "${name}" through this server. The person who configures it allows programs with --allow-program <name or path>, or any with --allow-program \'*\'; none are allowed by default.',
    now: 'This needs a person\'s permission: start "${name}".',
    decided: "the owner, 2026-11-09 (Yam as an extension of the harness, D4)",
    changelog: "CHANGELOG.md, Unreleased, Changed: an agent refused a program is told it needs a person's permission, not to ask for --allow-program (W6H-D4)",
  },
  {
    id: "W6H-D4",
    rule: "app",
    was: 'An agent may not drive "${name}" through this server. The person who configures it allows applications with --allow-app <name>, or any with --allow-app \'*\'; none are allowed by default, because typing into a running application — a terminal — runs anything.',
    now: "This needs a person's permission: drive ${name}.",
    decided: "the owner, 2026-11-09 (Yam as an extension of the harness, D4)",
    changelog: "CHANGELOG.md, Unreleased, Changed: an agent refused an application is told it needs a person's permission, not to ask for --allow-app (W6H-D4)",
  },
];

const NONE = {};
const SHELL = "bash";
const connect = (args) => ({ operation: "connect", args });
const navigate = (url) => ({ operation: "act", args: { action: "navigate", args: { url } } });

/** Every case: a launch policy, an operation, and what e5cd7c2 answered. */
const cases = [
  ["a file: page, no flag", NONE, connect({ url: "file:///etc/passwd" })],
  ["a file: page, allowed", { allowFileUrls: true }, connect({ url: "file:///etc/passwd" })],
  ["a data: page", NONE, connect({ url: "data:text/html,<h1>x</h1>" })],
  ["a javascript: page", NONE, connect({ url: "javascript:alert(1)" })],
  ["an ftp: page", NONE, connect({ url: "ftp://example.com/" })],
  ["an http page", NONE, connect({ url: "http://127.0.0.1:1/" })],
  ["an endpoint off loopback", NONE, connect({ attach: "http://10.0.0.5:9222" })],
  ["an endpoint that is not a URL", NONE, connect({ attach: "not a url" })],
  ["a terminal's program, nothing allowed", NONE, connect({ adapter: "process", app: "python3" })],
  ["a terminal's program, another allowed", { allowPrograms: [SHELL] }, connect({ adapter: "process", app: "python3" })],
  ["a terminal's program by a path the name does not cover", { allowPrograms: ["sh"] }, connect({ adapter: "process", app: "/tmp/x/sh" })],
  ["a terminal's program by launch.path", NONE, connect({ adapter: "process", launch: { path: "/bin/sh" } })],
  ["a terminal's program, allowed", { allowPrograms: [SHELL] }, connect({ adapter: "process", app: SHELL })],
  ["a running application, nothing allowed", NONE, connect({ adapter: "atspi", app: "gedit" })],
  ["a running application, another allowed", { allowApps: ["Terminal"] }, connect({ adapter: "atspi", app: "gedit" })],
  ["a running application, allowed", { allowApps: ["gedit"] }, connect({ adapter: "atspi", app: "GEdit" })],
  ["a launch by bundle beside an allowed app", { allowApps: ["TextEdit"] }, connect({ adapter: "ax", app: "TextEdit", launch: { bundle: "com.apple.Terminal" } })],
  ["a launch by path beside an allowed bundle", { allowPrograms: ["notepad"] }, connect({ adapter: "uia", launch: { bundle: "notepad", path: "C:\\Windows\\System32\\cmd.exe" } })],
  ["navigating to a file: page", NONE, navigate("file:///etc/passwd")],
  ["navigating to a file: page by the array spelling", NONE, navigate(["file:///etc/passwd"])],
  ["navigating to a javascript: page", NONE, navigate("javascript:alert(1)")],
  ["navigating to a path", NONE, navigate("/next")],
  ["an upload, not allowed", NONE, { operation: "act", args: { action: "upload", args: { paths: ["/etc/hostname"] } } }],
];

const UPLOAD =
  "An agent may not put a file from this machine into a page through this server; start it " +
  "with --allow-upload to allow it.";

function answer(policy, { operation, args }) {
  if (operation === "connect") return rules.launchRefusal(args, policy);
  if (args.action === "navigate") {
    for (const url of rules.urlsIn(args.args?.url)) {
      const refused = rules.urlRefusal(url, policy);
      if (refused !== undefined) return refused;
    }
    return undefined;
  }
  if (args.action === "upload") return policy.allowUpload === true ? undefined : UPLOAD;
  return undefined;
}

const fixture = {
  extractedFrom: BASE,
  note: "Generated by extract-launch-refusals.mjs from the rule functions at the commit named, with the amendments listed under `amended`; do not edit by hand.",
  cases: cases.map(([name, policy, call]) => {
    const message = answer(policy, call);
    return {
      name,
      policy,
      ...call,
      expect: message === undefined ? null : { status: "refused", code: "PERMISSION_REQUIRED", message },
    };
  }),
  /*
   * The two coordination refusals, as templates: `${holder}` is filled with
   * whoever holds the target, at run time.
   */
  templates: {
    heldTarget: { status: "refused", code: "CONTROL_BUSY", message: '"${holder}" holds a session on this target; ask them to hand it over.' },
    closeHeld: { status: "refused", code: "CONTROL_BUSY", message: '"${holder}" holds this session, so it is theirs to close.' },
  },
  amended: AMENDMENTS,
};

/** The pattern of a rule's old sentence, with `${name}` as what it names. */
const ruleSentence = (was) => new RegExp(`^${was.split("${name}").map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("(.+)")}$`);

for (const amendment of AMENDMENTS.filter((one) => one.rule !== undefined)) {
  const pattern = ruleSentence(amendment.was);
  const rewrote = [];
  for (const one of fixture.cases) {
    const named = one.expect === null ? null : pattern.exec(one.expect.message);
    if (named === null) continue;
    one.expect.message = amendment.now.replace("${name}", named[1]);
    rewrote.push(one.name);
  }
  if (rewrote.length === 0) throw new Error(`${amendment.id}: no case at ${BASE} says the ${amendment.rule} rule's sentence the amendment names`);
  amendment.cases = rewrote;
}

for (const amendment of AMENDMENTS.filter((one) => one.template !== undefined)) {
  const template = fixture.templates[amendment.template];
  if (template?.message !== amendment.was) throw new Error(`${amendment.id}: ${amendment.template} at ${BASE} is not what the amendment says it was`);
  template.message = amendment.now;
}

writeFileSync(join(HERE, "launch-refusals.json"), `${JSON.stringify(fixture, null, 2)}\n`);
console.log(`${fixture.cases.length} cases, ${fixture.cases.filter((one) => one.expect !== null).length} refusals, from ${BASE}`);
