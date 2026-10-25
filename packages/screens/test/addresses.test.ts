/**
 * An address's password and tokens are never drawn (EX-04, EX-05; the wave 2U
 * verification, W2U-54).
 *
 * Connecting to `http://alice:hunter2pw@127.0.0.1:59999/callback?token=…` put
 * "Connected to alice:hunter2pw@127.0.0.1:59999/callback" on the status line,
 * and when the address did not answer, *Details* printed the broker's message
 * with the password and every query value in it, and *Copy* copied it. These
 * hold each place the model hands an address to a renderer: the status line's
 * sentences, a session's name (the list, the inspector, the cockpit), what a
 * failure keeps for *Details*, and the problem and the last action a session
 * shows. The texts are the real broker's, captured by the check.
 */
import { describe, expect, it } from "vitest";
import { actionById, fakeService, failureWords, problemFor, sessionName, surfaceOutcomeView } from "../src/index.js";
import { secretKey } from "../src/address.js";

/** What the person typed: a password in the address, and a token and an authorisation code in its query. */
const TYPED = "http://alice:hunter2pw@127.0.0.1:59999/callback?token=SEKRET_TOKEN_123&code=AUTHCODE_456";

/** What a real broker answered when that address did not answer (the wave 2U check's real-B5). */
const REFUSED =
  "page.goto: net::ERR_CONNECTION_REFUSED at http://alice:hunter2pw@127.0.0.1:59999/callback?token=SEKRET_TOKEN_123&code=AUTHCODE_456\n" +
  "Call log:\n\u001b[2m  - navigating to \"http://alice:hunter2pw@127.0.0.1:59999/callback?token=SEKRET_TOKEN_123&code=AUTHCODE_456\", waiting until \"load\"\u001b[22m\n";

/** And when an address carrying a reset token did not resolve (real-B5b). */
const UNRESOLVED =
  "page.goto: net::ERR_NAME_NOT_RESOLVED at https://no-such-host-v2u.invalid/reset?token=SEKRET_RESET_789\n" +
  "Call log:\n\u001b[2m  - navigating to \"https://no-such-host-v2u.invalid/reset?token=SEKRET_RESET_789\", waiting until \"load\"\u001b[22m\n";

/** The user name, the password, and every value a secret-looking key held. */
const SECRET = /alice|hunter2pw|SEKRET_TOKEN_123|AUTHCODE_456|SEKRET_RESET_789|DECLARED_SECRET_42/;

const ok = (result: unknown): unknown => ({ schemaVersion: "1.0", requestId: "req_test", status: "succeeded", result });
const failed = (code: string, message: string): unknown => ({ schemaVersion: "1.0", requestId: "req_test", status: "failed", error: { code, message, retryable: false } });

describe("an address's password and tokens are never drawn (W2U-54)", () => {
  it("the status line says where it connected without the password, the query or the fragment", async () => {
    const service = fakeService({ surface: { connect: ok({ sessionId: "s_1", adapter: "playwright", kind: "web" }) } });
    const shown = await actionById("surface.connect")!.run(service, { target: TYPED, headed: false });
    expect(shown.ok).toBe(true);
    expect(shown.message).toBe("Connected to 127.0.0.1:59999/callback, without a window.");
    const fragment = await actionById("surface.connect")!.run(service, { url: "https://bob:pw-77@shop.example.com/pay#access_token=SEKRET_TOKEN_123" });
    expect(fragment.message).toBe("Connected to shop.example.com/pay, in a window you can see.");
  });

  it("a request's sentence keeps its address, with a secret-looking value masked", async () => {
    const service = fakeService({ surface: { request: ok({ response: { status: 200 } }) } });
    const sent = await actionById("surface.request")!.run(service, { selected: "s_1", url: "/api/items?key=DECLARED_SECRET_42&page=2" });
    expect(sent.message).toBe("GET /api/items?key=•••&page=2 → 200");
    expect(sent.message).not.toMatch(SECRET);
  });

  it("a session is named by its address without what it carried, in the list, the inspector and the cockpit", () => {
    expect(sessionName({ kind: "web", adapter: "playwright", label: TYPED }, 0)).toBe("Page · 127.0.0.1:59999/callback");
    expect(sessionName({ kind: "http", adapter: "http", label: "https://user:tok-91@api.example.com/v2?api_key=SEKRET_TOKEN_123" }, 1)).toBe("API · api.example.com/v2");
    // A name that is not an address is left as it is.
    expect(sessionName({ kind: "native", adapter: "ax", label: "TextEdit" }, 2)).toBe("App · TextEdit");
  });

  it("Details keeps what the system said, word for word, but for the password and the secret-looking values", () => {
    for (const said of [REFUSED, UNRESOLVED]) {
      const words = failureWords(said);
      expect(words.details).not.toMatch(SECRET);
      expect(words.sentence).not.toMatch(SECRET);
    }
    const details = failureWords(REFUSED).details;
    // Everything else stays, so the text can still be read and reported.
    expect(details).toContain("net::ERR_CONNECTION_REFUSED at http://•••@127.0.0.1:59999/callback?token=•••&code=•••");
    expect(details).toContain('navigating to "http://•••@127.0.0.1:59999/callback?token=•••&code=•••"');
    expect(failureWords(UNRESOLVED).details).toContain("https://no-such-host-v2u.invalid/reset?token=•••");
  });

  it("an ordinary query value, and an address with nothing in it to hide, are left as they were", () => {
    const plain = "page.goto: net::ERR_CONNECTION_REFUSED at http://127.0.0.1:4173/search?q=shoes&page=2";
    expect(failureWords(plain).details).toBe(plain);
    const many = failureWords("GET https://api.example.com/v1?author=ada&keyword=x&apiKey=abc123&X-Amz-Signature=f00d&client_secret=s3 failed: fetch failed").details;
    expect(many).toContain("author=ada&keyword=x&apiKey=•••&X-Amz-Signature=•••&client_secret=•••");
  });

  /*
   * A key that writes its words together, in lower case, names a secret as
   * much as one that splits them: ngrok's authtoken, an apitoken, an
   * accesstoken. secretKey split at _ - . and at a change of case only, so
   * these were kept, on the status line after a request and in Details and
   * Copy (the wave 3a verification's re-check of W2U-54). Words that only
   * contain a secret's word — keyword, author, postcode, monkey, passport —
   * still do not name one.
   */
  it("a key with its words run together still names a secret, and a word that only contains one does not", async () => {
    const service = fakeService({ surface: { request: ok({ response: { status: 200 } }) } });
    const sent = await actionById("surface.request")!.run(service, { selected: "s_1", url: "/api/items?apitoken=RUN_TOGETHER_1&page=2" });
    expect(sent.message).toBe("GET /api/items?apitoken=•••&page=2 → 200");
    const details = failureWords(
      "page.goto: net::ERR_CONNECTION_REFUSED at http://127.0.0.1:59999/callback?authtoken=RUN_TOGETHER_2&accesstoken=RUN_TOGETHER_3&privatekey=RUN_TOGETHER_4&secretkey=RUN_TOGETHER_5&refreshtoken=RUN_TOGETHER_6&keyword=x&author=ada&postcode=n1&monkey=1&passport=p",
    ).details;
    expect(details).not.toMatch(/RUN_TOGETHER/);
    expect(details).toContain("keyword=x&author=ada&postcode=n1&monkey=1&passport=p");
  });

  /*
   * W3A-71's rest (the wave 3b verification's re-check, recheck-words). The
   * endings W3A-71 added are the secret words that are one on their own;
   * a secret word run together with the one before it — an auth key, an
   * OAuth code, PHP's session id, a database password — was still one word
   * no ending knew, and kept: authkey, authcode, PHPSESSID, dbpwd. Each is a
   * secret word with a word before it that says whose, so the endings are
   * those pairs, and the bare "key", "code" and "pass" still end keyword,
   * postcode and bypass and name nothing.
   */
  it("a secret word run together with the word before it still names a secret: authkey, authcode, PHPSESSID, dbpwd", () => {
    const keys = ["authkey", "sessionkey", "signingkey", "masterkey", "clientkey", "authcode", "oauthcode", "PHPSESSID", "sessid", "dbpwd", "userpwd", "dbpass", "adminpass", "urlsig", "hmacsig", "smsotp", "x_authkey", "passcode", "accesscode", "smscode", "securitycode", "appkey", "accountkey", "sharedkey", "subscriptionkey"];
    const kept = ["keyword", "author", "postcode", "monkey", "passport", "barcode", "zipcode", "statuscode", "hotkey", "turkey", "bypass", "compass", "spin", "design"];
    const url = `http://127.0.0.1:59999/callback?${[...keys.map((one, at) => `${one}=PAIRED_${String(at)}_X`), ...kept.map((one) => `${one}=v`)].join("&")}`;
    const details = failureWords(`page.goto: net::ERR_CONNECTION_REFUSED at ${url}`).details;
    expect(keys.filter((_, at) => details.includes(`PAIRED_${String(at)}_X`)), "kept, though each names a secret").toEqual([]);
    expect(details).toContain(kept.map((one) => `${one}=v`).join("&"));
  });

  /*
   * And a second key of one kind, numbered, and the one-time codes a second
   * factor is recovered by (the wave 3b verification's second re-check of
   * W3B-27, check2-broker): `apikey2`, `pwd2` and `sessionkey2` ended in a
   * digit no ending reads past, and a recovery, backup or two-factor code, an
   * HMAC's or a private key, and a user's PIN were kept.
   */
  it("a numbered secret key, and a second factor's recovery code, still name a secret", () => {
    const keys = ["apikey2", "pwd2", "sessionkey2", "authtoken1", "recoverycode", "backupcode", "twofactorcode", "tfacode", "unlockcode", "privkey", "hmackey", "userpin"];
    const kept = ["keyword", "author", "postcode", "zipcode", "barcode", "statuscode", "monkey", "hotkey", "turkey", "spin", "page2", "item3"];
    const url = `http://127.0.0.1:59999/callback?${[...keys.map((one, at) => `${one}=PAIRED_${String(at)}_X`), ...kept.map((one) => `${one}=v`)].join("&")}`;
    const details = failureWords(`page.goto: net::ERR_CONNECTION_REFUSED at ${url}`).details;
    expect(keys.filter((_, at) => details.includes(`PAIRED_${String(at)}_X`)), "kept, though each names a secret").toEqual([]);
    expect(details).toContain(kept.map((one) => `${one}=v`).join("&"));
  });

  /*
   * And in the plural, or a secret word numbered on its own (wave 4's
   * verification, re-checking W3B-27): `tokens`, `api_keys`, `passwords`,
   * `secrets`, `accesstokens` and `pin2` matched no word and no ending, and
   * were kept (W4-26).
   */
  /*
   * The plural of a word that ends in s is es (the revert round, re-checking
   * W4-26): `dbpasses` and `userpasses` matched no ending, and `passes` and
   * `pass2` no word, so their values were drawn whole. Held as the rule, for
   * every word and ending that ends in s, x, z, ch or sh; not a word that only
   * ends in pass, as bypass and compass do.
   */
  it("a secret word that ends in s, in the plural or numbered, still names a secret (W4-112)", () => {
    const keys = ["dbpasses", "userpasses", "adminpasses", "rootpasses2", "loginpasses", "passes", "pass2", "user_passes", "DbPasses", "passphrases", "credentials2"];
    const kept = ["bypasses", "compasses", "classes", "addresses", "processes", "glasses", "passengers", "passports", "bosses", "access"];
    for (const one of keys) expect(secretKey(one), one).toBe(true);
    for (const one of kept) expect(secretKey(one), one).toBe(false);
    const url = `http://127.0.0.1:59999/callback?${[...keys.map((one, at) => `${one}=PLURAL_${String(at)}_X`), ...kept.map((one) => `${one}=v`)].join("&")}`;
    const details = failureWords(`page.goto: net::ERR_CONNECTION_REFUSED at ${url}`).details;
    expect(keys.filter((_, at) => details.includes(`PLURAL_${String(at)}_X`)), "kept, though each names a secret").toEqual([]);
    expect(details).toContain(kept.map((one) => `${one}=v`).join("&"));
  });

  it("a secret word in the plural, or numbered on its own, still names a secret", () => {
    const keys = ["tokens", "api_keys", "passwords", "secrets", "accesstokens", "pin2", "apiKeys", "privatekeys", "authtokens2"];
    const kept = ["keywords", "authors", "postcodes", "monkeys", "hotkeys", "passports", "bypasses", "spins", "pages2", "items"];
    const url = `http://127.0.0.1:59999/callback?${[...keys.map((one, at) => `${one}=PLURAL_${String(at)}_X`), ...kept.map((one) => `${one}=v`)].join("&")}`;
    const details = failureWords(`page.goto: net::ERR_CONNECTION_REFUSED at ${url}`).details;
    expect(keys.filter((_, at) => details.includes(`PLURAL_${String(at)}_X`)), "kept, though each names a secret").toEqual([]);
    expect(details).toContain(kept.map((one) => `${one}=v`).join("&"));
  });

  it("a session's problem and its last action show the broker's words without them", () => {
    const problem = problemFor("CONNECT_FAILED", REFUSED) ?? problemFor("TIMEOUT", REFUSED);
    expect(problem?.message).not.toMatch(SECRET);
    const view = surfaceOutcomeView({ act: failed("OUTCOME_UNKNOWN", "GET http://127.0.0.1:59999/api/items?token=SEKRET_TOKEN_123 failed: fetch failed") });
    expect(view?.summary).not.toMatch(SECRET);
    expect(view?.raw).not.toMatch(SECRET);
    expect(view?.problem?.message).not.toMatch(SECRET);
  });
});
