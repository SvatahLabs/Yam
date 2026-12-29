/**
 * Whose computer control a person reads about (2026-12-28; the owner: "Yes,
 * adapt the screen package for Yuj."). Yam's own sentences say "Yam". A
 * program that uses this package under its own name gives that name, and the
 * same sentences say it.
 *
 * The name goes into a sentence before anything else does, never into a
 * finished one: a window or an application that is called Yam keeps its name.
 */
export const PRODUCT = "Yam";

/** Letters (with the marks some scripts write on them), digits, spaces, dots, hyphens and underscores: the name also goes into the macOS helper's program, inside its quotes. */
const PLAIN_NAME = /^[\p{L}\p{N}](?:[\p{L}\p{M}\p{N} ._-]{0,38}[\p{L}\p{M}\p{N}])?$/u;

/** The name to say, `Yam` unless one is given; a name that is not plain is refused. */
export function productName(name: string | undefined): string {
  if (name === undefined) return PRODUCT;
  if (!PLAIN_NAME.test(name)) throw new TypeError("A product's name is 1 to 40 letters, digits, spaces, dots, hyphens or underscores, and begins and ends with a letter or a digit.");
  return name;
}

/** A sentence written for Yam, said for `product`. Only for a sentence nothing has been put into yet. */
export function saidFor(sentence: string, product: string): string {
  return product === PRODUCT ? sentence : sentence.replace(/\bYam\b/g, () => product);
}

/**
 * The macOS helper's program, its sentences said for `product`. The one line
 * that is a rule and not a sentence stays: which application's own mark over
 * the screen is Yam's (`YAM_APP`), and so is left out of the window list.
 */
export function helperSaidFor(program: string, product: string): string {
  if (product === PRODUCT) return program;
  return program
    .split("\n")
    .map((line) => (line.startsWith("var YAM_APP = ") ? line : saidFor(line, product)))
    .join("\n");
}
