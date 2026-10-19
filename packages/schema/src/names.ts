/**
 * A name as a person reads it, to compare one with another (design §7.1;
 * W2U-08, W2U-32, W3A-27, W3A-83).
 *
 * Here, in the contract's package, because two sides read names and must
 * read them alike: the views, which mark a client that gives a paired
 * agent's name (`@svatah/yam-screens`), and the broker, which refuses a
 * script a holder's name that reads as the person's, the app's or an
 * agent's (`@svatah/yam-surface-control`, gate.ts). Each kept a table of its
 * own; W3A-27 taught the views' more letters and the broker's was left
 * behind (W3A-83). The import boundaries let both import this package and
 * neither the other.
 *
 * A client that is not paired names itself, and can give the name of an
 * agent the person paired — or a name that only looks like it: "Claude Cоde"
 * with a Cyrillic о, "Claude Code" with a zero-width space in it, a fullwidth
 * Ｃ. To say so, a name is read folded:
 *
 * - a blank that stands where a space would be is a space: the Hangul fillers
 *   and the braille blank;
 * - a compatibility form is its letter (NFKD): fullwidth, circled,
 *   mathematical;
 * - what draws as nothing, or only on the letter before it, is gone: control,
 *   format and combining characters and every other default-ignorable code
 *   point — a joiner, a direction mark, a variation selector, an accent;
 * - a Cyrillic or Greek letter that passes for a Latin one is that letter —
 *   the table below — and so are Latin's own stand-ins: a capital I or a one
 *   for an l, a zero for an o;
 * - and so are Latin's small capitals (ᴄ ᴅ ᴜ …), its alpha ɑ, script ɡ and
 *   dotless ı ȷ, and the Lisu letters drawn as Latin capitals (ꓚ ꓡ ꓮ …)
 *   (W3A-27: "Claude ᴄode", "Clɑude Code" and "ꓚlaude ꓚode" passed);
 *
 * which is `lettersAsRead`; and `foldName` reads past what a name says in
 * brackets after itself — "(paired)", "(beta)" — and its punctuation, signs,
 * spacing and case (W3A-27: "Claude-Code", "ClaudeCode", "Claude Code ✓"
 * passed).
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
  /*
   * Latin's small capitals, its alpha, script g and dotless i and j (W3A-27):
   *
   *   ᴀ ʙ ᴄ ᴅ ᴇ ꜰ ɢ ʜ ɪ ᴊ ᴋ ʟ ᴍ ɴ ᴏ ᴘ ꞯ ʀ ꜱ ᴛ ᴜ ᴠ ᴡ ʏ ᴢ   ɑ ɡ ı ȷ
   */
  ...pairs(
    "\u1D00\u0299\u1D04\u1D05\u1D07\uA730\u0262\u029C\u026A\u1D0A\u1D0B\u029F\u1D0D\u0274\u1D0F\u1D18\uA7AF\u0280\uA731\u1D1B\u1D1C\u1D20\u1D21\u028F\u1D22\u0251\u0261\u0131\u0237",
    "abcdefghijklmnopqrstuvwyzagij",
  ),
  /*
   * The Lisu letters drawn as Latin capitals (W3A-27):
   *
   *   ꓐ ꓑ ꓓ ꓔ ꓖ ꓗ ꓙ ꓚ ꓜ ꓝ ꓟ ꓠ ꓡ ꓢ ꓣ ꓦ ꓧ ꓪ ꓫ ꓬ ꓮ ꓰ ꓲ ꓳ ꓴ
   */
  ...pairs(
    "\uA4D0\uA4D1\uA4D3\uA4D4\uA4D6\uA4D7\uA4D9\uA4DA\uA4DC\uA4DD\uA4DF\uA4E0\uA4E1\uA4E2\uA4E3\uA4E6\uA4E7\uA4EA\uA4EB\uA4EC\uA4EE\uA4F0\uA4F2\uA4F3\uA4F4",
    "BPDTGKJCZFMNLSRVHWXYAEIOU",
  ),
]);

/** What draws as a blank where a space would be: the Hangul fillers and the braille blank. */
const BLANK = /[\u115F\u1160\u3164\uFFA0\u2800]/gu;

/** What draws as nothing, or only on the letter before it: control, format and combining characters, and every other default-ignorable code point. */
const UNSEEN = /[\p{Cc}\p{Cf}\p{M}\p{Default_Ignorable_Code_Point}]/gu;

/**
 * A name's letters as a person reads them: its blanks spaces, its
 * compatibility forms their letters, what draws as nothing gone, and every
 * lookalike the letter it passes for. Its case, spacing and punctuation are
 * as they were, for a reader that needs its words (the broker's "You …").
 */
export function lettersAsRead(name: string): string {
  const letters = name.replace(BLANK, " ").normalize("NFKD").replace(UNSEEN, "");
  return (
    [...letters]
      .map((one) => LOOKALIKE.get(one) ?? one)
      .join("")
      // Latin's own stand-ins, read before case is dropped: a capital I and a one are drawn as an l, a zero as an o.
      .replace(/[I1]/g, "l")
      .replace(/0/g, "o")
  );
}

/** A name as a person reads it: two names that fold to the same are, to a person, the same name. */
export function foldName(name: string): string {
  return (
    lettersAsRead(name)
      // What it says in brackets after itself, then its punctuation, signs and spacing, are not read (W3A-27).
      .replace(/[([{][^)\]}]*[)\]}]/g, " ")
      .replace(/[\p{P}\p{S}\s]+/gu, "")
      .toLowerCase()
  );
}
