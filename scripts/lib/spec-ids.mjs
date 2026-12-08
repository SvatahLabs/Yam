/**
 * Specification ids, which a reader of the user pages has no use for
 * (docs/spec/computer-control/release-0.2.12.md § 6).
 *
 * The code's comments keep their ids for the people who work on Yam; what is
 * generated from them for a reader (`scripts/docs.mjs`) goes through
 * `dropSpecIds`, and `tools/repo-checks/test/no-spec-ids.test.ts` reads every
 * user page with `findSpecIds`.
 */

/** What looks like an id and is not one. */
const NOT_IDS = new Set(["SHA-1", "SHA-256", "SHA-384", "SHA-512", "UTF-8", "UTF-16", "ISO-8601", "ES-2022", "AES-256", "X-11"]);

/** One id, in any of the shapes the specification uses. */
const ID_SOURCE = [
  String.raw`REQ-[A-Z]+-\d+[a-z]?`,
  String.raw`\b(?:LLD|HLD|[Dd]esign|[Rr]equirements|[Ss]pec)\s+§\s?\d+(?:\.\d+)*(?:\s*[–-]\s*§?\d+(?:\.\d+)*)?`,
  String.raw`§\s?\d+(?:\.\d+)*(?:\s*[–-]\s*§?\d+(?:\.\d+)*)?`,
  String.raw`\bDraft \d+(?:\.\d+)*`,
  String.raw`\bT\d+(?:\.\d+)+\b`,
  String.raw`\b[A-Z][A-Z0-9]{0,3}-[A-Z]?\d+[a-z]?\b`,
  /* A decision of the owner's, numbered in a spec: D12, H4. */
  String.raw`\b[DH]\d{1,2}\b`,
].join("|");

/** Every id in `text`, with what is not one left out. */
export function findSpecIds(text) {
  return [...text.matchAll(new RegExp(ID_SOURCE, "g"))].map((one) => one[0]).filter((one) => !NOT_IDS.has(one));
}

/**
 * `text` without its ids, line by line: a line with none is left exactly as
 * it is, so code and tables keep their spacing. A parenthesis that holds only
 * ids goes, with the space before it; an id among other words in a
 * parenthesis goes with its separator; an id left in running text goes with
 * the space before it.
 */
export function dropSpecIds(text) {
  return text
    .split("\n")
    .map((line) => (findSpecIds(line).length === 0 ? line : dropFromLine(line)))
    .join("\n");
}

function dropFromLine(line) {
  /* An id in a code span is still an id: the span goes with it. */
  line = line.replace(new RegExp(`\`(${ID_SOURCE})\``, "g"), (whole, id) => (NOT_IDS.has(id) ? whole : id));
  const ids = new RegExp(ID_SOURCE, "g");
  const withoutIds = (text) => text.replace(ids, (one) => (NOT_IDS.has(one) ? one : ""));
  /* A part of a parenthesis that held an id: what is left, or nothing when only a fragment is ("'s …", a spec's name). */
  const cleaned = (part) => {
    if (findSpecIds(part).length === 0) return part.trim();
    const left = withoutIds(part).replace(/\s+/g, " ").trim();
    if (left === "" || /^['’]s\b/.test(left) || /^[\w-]+$/.test(left) || /^[\w-]+ (?:design|spec|requirements)$/.test(left)) return "";
    return left;
  };
  let out = line.replace(/ ?\(([^()]*)\)/g, (whole, inner) => {
    if (findSpecIds(inner).length === 0) return whole;
    const pieces = inner.split(/(\s*[;,]\s*)/);
    const kept = [];
    for (let index = 0; index < pieces.length; index += 2) {
      const part = cleaned(pieces[index]);
      if (part === "") continue;
      if (kept.length > 0) kept.push(pieces[index - 1]);
      kept.push(part);
    }
    if (kept.length === 0) return "";
    return `${whole.startsWith(" ") ? " " : ""}(${kept.join("")})`;
  });
  /* In running text a sentence leans on the id: it says what the id stood for. */
  out = out
    .replace(/\b(?:LLD|HLD|[Dd]esign)\s+§\s?\d+(?:\.\d+)*/g, "the design")
    .replace(/(?<![\w-])REQ-[A-Z]+-\d+[a-z]?/g, "the requirement")
    .replace(/\bDraft \d+(?:\.\d+)*(?: §\s?\d+(?:\.\d+)*)?/g, "an earlier draft")
    .replace(/\b(the requirement|the design)(?:\/(?:the requirement|\d+))+/g, "$1")
    .replace(/(^|[.:] |\| )the (requirement|design)\b/g, (_, lead, word) => `${lead}The ${word}`);
  out = out.replace(new RegExp(`( ?)(?:${ID_SOURCE})`, "g"), (whole) => (NOT_IDS.has(whole.trim()) ? whole : ""));
  const indent = /^\s*/.exec(out)[0];
  return indent + out.slice(indent.length).replace(/ +([.,;:])/g, "$1").replace(/\( +/g, "(").replace(/ {2,}/g, " ");
}
