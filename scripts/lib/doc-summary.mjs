/**
 * A doc comment's summary in the API reference (W4-141): its first sentence,
 * whole, across the lines it is wrapped on. The reference took the first line,
 * so about 191 of its rows ended mid-sentence ("…beyond its box (W3A-11): what
 * an X"). A sentence ends at ".", "!" or "?" (with any closing quote, bracket
 * or backtick) before a space and a word that does not start in lower case, or
 * at the paragraph's end: "e.g. a name" and "§7.5" do not end one. A first
 * paragraph with no sentence end is whole as it is.
 */
export function docSummary(doc) {
  const paragraph = (doc.split(/\n[ \t]*\n/)[0] ?? "").replace(/\s+/g, " ").trim();
  const end = /[.!?]["'`)\]»]*(?= [^a-z]|$)/.exec(paragraph);
  return end === null ? paragraph : paragraph.slice(0, end.index + end[0].length);
}
