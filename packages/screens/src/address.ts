/**
 * An address as it may be drawn (EX-04, EX-05; the wave 2U verification,
 * W2U-54).
 *
 * Connecting to `http://alice:hunter2pw@127.0.0.1:59999/callback?token=…` put
 * "Connected to alice:hunter2pw@127.0.0.1:59999/callback" on the status line:
 * the label dropped the scheme and the query, and kept the password. When the
 * address did not answer, *Details* printed the broker's message with the
 * password, the token and the authorisation code in it, word for word, and
 * *Copy* copied them. The broker's own name for a session drops all of it
 * (W1B-32); the screens did not.
 *
 * Two shapes, for the two places an address is drawn:
 *
 * - **A label** — the status line's "Connected to …", a session's name in the
 *   list, the inspector and the cockpit — is where it is: the host and the
 *   path, with no user name, password, query or fragment.
 * - **What the system said** — *Details*, what *Copy* copies, a session's
 *   problem and its last action — keeps every word but these: an address's
 *   user name and password, whatever they are, and the value of each query or
 *   fragment key that names a secret (`SECRET_WORDS`). Each is drawn as
 *   `•••`, so a person can still see that something was there.
 *
 * What is not masked, and why: an agent's request is shown exactly as asked,
 * address and all, because what a person allows is what they read (design
 * §7.1, W2-21); a project's own files (the API screen's requests, the base
 * URL in Settings) are the person's to read and edit. A secret that is not in
 * a secret-looking key — a token in a path, or a value someone declared — is
 * the broker's to withhold (SF-15, W1B-22): the screens cannot know it.
 */

/** What is drawn where a secret was: the dots a password field draws. */
export const HIDDEN = "•••";

/**
 * The words that make a query or fragment key a secret's. A key is split into
 * its words — at `_`, `-`, `.` and a change of case — and one of them here is
 * enough: `access_token`, `apiKey`, `X-Amz-Signature`, `client_secret`,
 * `code` and `sig` are secrets; `author`, `keyword`, `postcode` and `page` are
 * not. A value that is not a secret but sits under one of these is masked
 * too, which costs a person nothing they need.
 */
const SECRET_WORDS: ReadonlySet<string> = new Set([
  "token",
  "key",
  "apikey",
  "secret",
  "password",
  "passwd",
  "pwd",
  "pass",
  "passphrase",
  "code",
  "sig",
  "signature",
  "auth",
  "authorization",
  "credential",
  "credentials",
  "session",
  "sessionid",
  "jsessionid",
  "sid",
  "jwt",
  "bearer",
  "otp",
  "pin",
  "cookie",
]);

/**
 * The endings that name a secret in a key that writes its words together in
 * lower case — `authtoken`, `apitoken`, `accesstoken`, `privatekey` — which
 * the split below reads as one word, so they were kept (the wave 3a
 * verification). Only endings that are a secret on their own or as a pair: not
 * a bare "key", "code" or "pass", which end keyword, postcode and bypass.
 *
 * And a secret word run together with the word before it that says whose
 * (W3A-71's rest, the wave 3b verification): an auth, session or signing
 * key, an auth or OAuth code, PHP's `PHPSESSID`, a database or user password
 * (`dbpwd`, `adminpass`), a URL's or an HMAC's signature, a one-time code
 * sent by text. Each was one word no ending knew, and kept. And a passcode,
 * an access, text or security code, an app's, an account's, a shared or a
 * subscription key, which the first list missed (W3B-27's re-check). And
 * each numbered — `apikey2`, `pwd2`, `authtoken1` were kept — a second
 * factor's recovery, backup or unlock code, a private or HMAC key, and a
 * user's or a card's PIN (its second re-check). And each in the plural, and
 * a secret word numbered on its own: `tokens`, `api_keys`, `accesstokens`,
 * `pin2` were kept (W4-26). The plural of one that ends in s, x, z, ch or sh
 * is es: `dbpasses` and `userpasses` were kept (W4-112).
 */
const SECRET_ENDINGS =
  /(?:token|secret|password|passwd|passphrase|signature|credentials?|sessionid|sessid|pwd|otp|(?:api|private|priv|hmac|secret|access|auth|session|signing|master|client|encryption|license|app|account|shared|subscription)key|(?:auth|oauth|verification|reset|mfa|otp|pass|access|sms|security|recovery|backup|twofactor|tfa|2fa|unlock)code|(?:db|user|admin|root|login)pass|(?:user|login|card|sim)pin|(?:url|hmac|request|req)sig)(?:(?<=[sxz]|[cs]h)es|s)?\d*$/;

/**
 * A word as the list has it: without the number after it, and without its
 * plural's s, or its es after s, x, z, ch or sh. `pass2` lost its last s with
 * the number, and `passes` kept its e (W4-112).
 */
const singular = (word: string): readonly string[] => {
  const bare = word.replace(/\d+$/, "");
  return [bare, bare.replace(/s$/, ""), bare.replace(/(?<=[sxz]|[cs]h)es$/, "")];
};

/** Whether a query or fragment key names a secret, by its words. */
export function secretKey(name: string): boolean {
  let key = name;
  try {
    key = decodeURIComponent(name);
  } catch {
    // Not percent-encoded after all: read as written.
  }
  const words = key
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((one) => one !== "");
  return words.some((one) => singular(one).some((each) => SECRET_WORDS.has(each)) || SECRET_ENDINGS.test(one)) || SECRET_WORDS.has(words.join(""));
}

const SCHEME = /^[a-z][a-z0-9+.-]*:\/\//i;
/** The schemes a label is drawn without, as it always was: a page's and a socket's. */
const WEB = /^(https?|wss?):\/\//i;

/**
 * An address as a label: the host and the path. Text, not `new URL(…)`: a
 * parsed address comes back with its host lower-cased, an international one in
 * punycode and its path re-encoded, which is not what the person typed. A name
 * that is not an address — an app's, a program's — is left as it is.
 */
export function addressLabel(address: string): string {
  const scheme = SCHEME.exec(address);
  if (scheme === null) return address;
  const rest = address
    .slice(scheme[0].length)
    // `user:password@`, up to the last `@` before the path, so a password with an `@` in it goes too.
    .replace(/^[^/?#]*@/, "")
    .replace(/[?#].*$/, "");
  return WEB.test(address) ? rest : `${scheme[0]}${rest}`;
}

/** Characters that end a value written into a message: a quote, a space, a bracket. */
const VALUE = /[^\s&#;"'<>`]*/;

/**
 * Text with every address in it kept but for its user name and password and
 * its secret-looking values (`secretKey`) — for *Details*, *Copy*, and any
 * place the system's own words are drawn. Everything else is left exactly as
 * it was, so the text can still be read and reported.
 */
export function hideAddressSecrets(text: string): string {
  return (
    text
      // `scheme://user:password@`: the whole of it, up to the last `@` before the path.
      .replace(/\b([a-z][a-z0-9+.-]*:\/\/)[^\s/?#"'<>`]*@/gi, `$1${HIDDEN}@`)
      // `?key=value`, `&key=value`, `#key=value`, `;key=value`: the value, when the key names a secret.
      .replace(new RegExp(`([?&#;])([^\\s=&#?;"'<>\`]+)=(${VALUE.source})`, "g"), (whole, mark: string, key: string, value: string) => {
        if (value === "" || !secretKey(key)) return whole;
        // A full stop or a bracket that ends the sentence is not part of the value.
        const trail = /[.,)\]]+$/.exec(value)?.[0] ?? "";
        return `${mark}${key}=${HIDDEN}${trail}`;
      })
  );
}
