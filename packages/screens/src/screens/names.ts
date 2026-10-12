/**
 * A name as a person reads it, to compare one with another (design §7.1;
 * W2U-32).
 *
 * A client that is not paired names itself, and can give the name of an
 * agent the person paired — or a name that only looks like it: "Claude Cоde"
 * with a Cyrillic о, "Claude Code" with a zero-width space in it, a fullwidth
 * Ｃ. Every view marked such a client as it marks any unpaired one, "not
 * paired — this is the name it gives itself", which leaves out what matters:
 * that it uses the name of an agent the person paired. To say so, a view
 * compares the names as they read, folded:
 *
 * - a blank that stands where a space would be is a space: the Hangul fillers
 *   and the braille blank;
 * - a compatibility form is its letter (NFKD): fullwidth, circled,
 *   mathematical;
 * - what draws as nothing, or only on the letter before it, is gone: control,
 *   format and combining characters and every other default-ignorable code
 *   point — a joiner, a direction mark, a variation selector, an accent;
 * - a Cyrillic or Greek letter that passes for a Latin one is that letter —
 *   the table below, the same as the broker's for a holder's name (W2U-08) —
 *   and so are Latin's own stand-ins: a capital I or a one for an l, a zero
 *   for an o;
 * - spacing and case are not read.
 *
 * It is not Unicode's whole list of confusables: another script's lookalike —
 * an Armenian օ, a Cherokee Ꭹ — is not in it. What it can tell is the
 * common case, and a name it cannot tell apart is still marked not paired.
 */

/** Each letter of one string with the letter at the same place in another. */
function pairs(from: string, to: string): Array<[string, string]> {
  return [...from].map((one, at) => [one, to[at]!]);
}

/*
 * The Cyrillic and Greek letters drawn as Latin ones, each with the Latin
 * letter it passes for, written as code points so the table can be read:
 *
 *   Cyrillic  А В Е К М Н О Р С Т У Х Ѕ І Ј Ү Һ Ӏ Ԛ Ԝ   а е о р с у х ѕ і ј ү һ ӏ ԁ ԛ ԝ ѵ
 *   Greek     Α Β Ε Ζ Η Ι Κ Μ Ν Ο Ρ Τ Υ Χ Ϲ Ϳ           α ο ν υ ι κ ρ χ γ ϲ ϳ ω η
 */
const LOOKALIKE: ReadonlyMap<string, string> = new Map([
  ...pairs("\u0410\u0412\u0415\u041A\u041C\u041D\u041E\u0420\u0421\u0422\u0423\u0425\u0405\u0406\u0408\u04AE\u04BA\u04C0\u051A\u051C", "ABEKMHOPCTYXSIJYHIQW"),
  ...pairs("\u0430\u0435\u043E\u0440\u0441\u0443\u0445\u0455\u0456\u0458\u04AF\u04BB\u04CF\u0501\u051B\u051D\u0475", "aeopcyxsijyhldqwv"),
  ...pairs("\u0391\u0392\u0395\u0396\u0397\u0399\u039A\u039C\u039D\u039F\u03A1\u03A4\u03A5\u03A7\u03F9\u037F", "ABEZHIKMNOPTYXCJ"),
  ...pairs("\u03B1\u03BF\u03BD\u03C5\u03B9\u03BA\u03C1\u03C7\u03B3\u03F2\u03F3\u03C9\u03B7", "aovuikpxycjwn"),
]);

/** What draws as a blank where a space would be: the Hangul fillers and the braille blank. */
const BLANK = /[\u115F\u1160\u3164\uFFA0\u2800]/gu;

/** What draws as nothing, or only on the letter before it: control, format and combining characters, and every other default-ignorable code point. */
const UNSEEN = /[\p{Cc}\p{Cf}\p{M}\p{Default_Ignorable_Code_Point}]/gu;

/** A name as a person reads it: two names that fold to the same are, to a person, the same name. */
export function foldName(name: string): string {
  const letters = name.replace(BLANK, " ").normalize("NFKD").replace(UNSEEN, "");
  return [...letters]
    .map((one) => LOOKALIKE.get(one) ?? one)
    .join("")
    // Latin's own stand-ins, read before case is dropped: a capital I and a one are drawn as an l, a zero as an o.
    .replace(/[I1]/g, "l")
    .replace(/0/g, "o")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}
