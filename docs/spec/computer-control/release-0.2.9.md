# Yam 0.2.9: install a GitHub release on a Mac, signed by the person's own identity

Status: **specified 2026-12-07, before the code.** The owner, 2026-12-07: "We will publish on github with a mechanism
for users to self sign." The release plan (step 2, and decisions 1 and 3) chose an install script, and Windows left
out of the release until it is tested.

## Why a script

Yam has no Developer ID and will not be notarized. What a release could ship for macOS until now was the app as the
build left it: signed ad hoc (YB-28), no hardened runtime. On a person's Mac that app has two problems.

- **Gatekeeper refuses it.** A zip or DMG downloaded by a browser carries the quarantine mark, and every file unpacked
  from it carries it too. Gatekeeper refuses a quarantined app that is not notarized, and the person has to find the
  way round it in System Settings.
- **Every update loses the macOS grants.** An ad-hoc signature's designated requirement is the build's own cdhash. TCC
  ties Accessibility and Screen Recording to that requirement, so each new version is a new program to macOS, and the
  person grants both again, every time.

A code-signing identity made on the person's own Mac fixes the second: the requirement becomes
`identifier "com.svatah.yam" and certificate leaf = H"<the certificate's SHA-1>"`, which every build signed by that
identity meets. (codesign writes `certificate leaf` for a certificate trusted for code signing only, as the script
trusts it, and `certificate root` for one also trusted as a basic X.509 anchor, as `docs/project/signing.md`'s identity
on this Mac is. Both pin the same certificate.) This is the route `docs/project/signing.md` § "Signing with a local identity" already uses for test
builds ("Yam Local Signing"). The script does it for the person, after checking what it downloaded, and clears the
quarantine mark from that checked app only, because the person ran the script to install it.

## What the person runs

In Terminal:

```bash
curl -fsSL https://github.com/SvatahLabs/Yam/releases/latest/download/install-yam-macos.sh | bash
```

or, with the files downloaded first (by a browser, so quarantined, and that is fine):

```bash
bash ~/Downloads/install-yam-macos.sh ~/Downloads/Yam-darwin-arm64-0.2.9.zip
```

`YAM_VERSION=0.2.9` picks a release other than the latest. `YAM_RELEASE_URL` replaces the release's download address
(a folder that holds the same files), for a staging copy and for tests. `YAM_INSTALL_DIR` replaces `/Applications`,
for tests.

## `install-yam-macos.sh`, step by step

`scripts/install-yam-macos.sh`, a release asset. Every line is inside functions and the last line calls `main`, so
`curl … | bash` runs nothing until the whole script has arrived. Nothing reads the script's standard input: questions
read `/dev/tty`, and with no terminal at all (a script run by another program) the script does not wait for Return.
Each step says what it is doing in one plain line; a failure says what failed and what the person can do, and leaves
`/Applications` as it was.

1. **This Mac.** macOS 13 or newer (the app's minimum). The tools it uses are macOS's own: `curl`, `shasum`, `ditto`,
   `codesign`, `security`, `/usr/bin/openssl`, `xattr`, `PlistBuddy`. The architecture is `arm64` on Apple silicon,
   including a Terminal running under Rosetta (`sysctl.proc_translated` is 1), and `x64` on Intel.
2. **The checksums.** `SHA256SUMS` from the release (or, for a zip given on the command line, the `SHA256SUMS`
   beside it when there is one, else the release's).
3. **The zip.** The single line of `SHA256SUMS` naming `Yam-darwin-<arch>-<version>.zip` says which file: none, or
   more than one, stops the script. It is downloaded (or the given file is used, and its name must be that line's).
   Its SHA-256 must be the line's, or the script stops before anything else happens. This catches a broken or
   substituted download; it does not prove who made the release, since both files come from the same place, and the
   docs say so.
4. **Unpacked** with `ditto` into a temporary folder. It must hold `Yam.app` whose `CFBundleIdentifier` is
   `com.svatah.yam`, or the script stops.
5. **The identity.** "Yam Local Signing", in the login keychain, found by `security find-identity -v -p codesigning`:
   - one valid identity of that name: it is used, by its SHA-1, and nothing is asked;
   - none, and no certificate of that name: it is made. The script first says what it will make, that the private key
     stays in the login keychain and cannot be exported, and that **macOS will ask for the person's password** to
     trust the certificate for code signing (and may ask once more, when `codesign` first uses the key: "Always
     Allow"). It waits for Return when there is a terminal. Then: a self-signed certificate made with
     `/usr/bin/openssl` (RSA 2048, SHA-256, ten years, `extendedKeyUsage = critical, codeSigning`,
     `keyUsage = critical, digitalSignature`, not a CA), packed as a PKCS#12 with a random one-time passphrase,
     imported with `security import -x -T /usr/bin/codesign` (key not extractable, `codesign` allowed), and trusted
     for code signing in the person's own trust settings (`security add-trusted-cert -p codeSign`, which is where macOS
     asks). The temporary files are removed whatever happens;
   - a certificate of that name that is not trusted (the trust was refused or removed): the script asks to trust it
     again rather than make a second one, because a second certificate would be a new requirement and lose the grants;
   - more than one valid identity of that name: the script stops and lists them, and says to delete the ones not
     wanted in Keychain Access. It does not guess which one the grants belong to.
6. **Signed**, inside out, as Forge signs a local build (`forge.config.ts` `macSigning`): every Mach-O file under
   `Contents`, and every `.framework` and `.app` bundle, deepest first, then the app, each with
   `codesign --force --sign <SHA-1> --options runtime --timestamp=none --entitlements <set>`. The sets are the local
   ones, written into the script, and a test holds them to the repository's files:
   - `Yam Helper (Plugin).app` and what is inside it: @electron/osx-sign's plugin default
     (`allow-unsigned-executable-memory`, `disable-library-validation`), as Forge leaves it;
   - `Yam Helper (GPU).app`, `Yam Helper (Renderer).app` and what is inside them: `entitlements.mac.local-helper.plist`;
   - everything else, the app included: `entitlements.mac.local.plist`.
   No timestamp: a self-signed signature gains nothing from Apple's timestamp server, and the install should not
   depend on reaching it.
7. **Verified:** `codesign --verify --deep --strict`, and the app's designated requirement names the identity's
   certificate (`certificate leaf = H"<SHA-1>"`, or `certificate root = H"<SHA-1>"` when the person's certificate is
   also trusted as an X.509 anchor). Either check failing stops the script, before anything is installed.
8. **Quarantine** is removed from the checked, signed app (`xattr -dr com.apple.quarantine`), and from nothing else.
9. **Installed** at `/Applications/Yam.app`:
   - if Yam is running from there, the script asks the person to quit it (Yam → Quit Yam) and waits, checking each
     time they press Return; with no terminal it stops instead;
   - a Yam already there is moved to the Trash as `Yam <its version>.app` (`Yam 0.2.8.app`; `Yam 0.2.8 2.app` when
     that name is taken), so the person can drag it back;
   - the new app is moved in. If that fails, the old one is moved back;
   - `/Applications` not writable by the person (not an administrator): the script says so and installs to
     `~/Applications` instead. The grants follow the signature, not the folder.
10. **Said at the end:** the version installed, "signed by Yam Local Signing on this Mac", where the previous copy
    went, and what comes next: open Yam; on a first install, grant Accessibility and Screen Recording when Yam asks;
    on an update, the grants carry over, and macOS asks once for the login password to let the new build use "Yam
    Safe Storage" (Always Allow). The keychain item's access list names each build by its own code hash when the
    signature has no Team ID, so this question comes with every update; only a Developer ID build avoids it.

Re-running the script with a newer release re-signs the new app with the same identity, so the requirement is the
same and macOS keeps the grants.

### What it does not do

- It does not make Gatekeeper accept the app: `spctl` still says rejected, and another Mac would refuse it. The app
  opens because it is not quarantined, on the Mac that signed it.
- No sudo, no change outside the login keychain, the person's trust settings, a temporary folder, the install folder
  and the Trash. It never touches `~/Library/Application Support/Yam`.
- No auto-update and no Homebrew (decision 1).
- Deleting the identity from the keychain means the next install makes a new one, and macOS asks for the grants again.
  The docs say so.

## Linux

The `.deb` needs no signing. It is in `SHA256SUMS`, and the docs say how to check it before installing:
`sha256sum --check --ignore-missing SHA256SUMS`.

## Windows

Left out of the release until it has been run on a real Windows computer (decision 3). `release.yml` still builds the
Windows installer, as a workflow artifact, and attaches nothing for Windows. The release notes say Windows comes later.

## `release.yml`

- `app-installers` builds as before (macOS arm64 and Intel, Linux, Windows), signs only with secrets (the Developer ID
  and Windows certificate steps stay, and do nothing without them), and uploads its `out/make` as a workflow artifact
  per leg. It no longer attaches anything to the release itself.
- A new job, `release-assets`, after `app-installers`, collects exactly what the release ships: `Yam-darwin-arm64-*.zip`,
  `Yam-darwin-x64-*.zip`, `yam_*_amd64.deb` and `scripts/install-yam-macos.sh`. Each must be exactly one file, or the
  job fails. It writes `SHA256SUMS` over the four (`sha256sum`, the format `shasum -a 256 -c` reads), uploads all five
  as a workflow artifact, and on a tag attaches them to the release.
- So the DMG, the Linux `.zip` and the Windows installers stay workflow artifacts. A DMG of an ad-hoc app is the
  Gatekeeper refusal this release avoids; when there is a Developer ID it can come back.
- `publish` waits for `release-assets` too.

## Tests

`tools/repo-checks/test/install-script.test.ts`, on the script itself (`bash`, with the script sourced and `main` not
run):
- it parses (`bash -n`), keeps every command in functions with `main "$@"` last, and reads questions from `/dev/tty`;
- the architecture: `arm64`, `x86_64` → `x64`, `x86_64` under Rosetta → `arm64`, anything else refused;
- `SHA256SUMS`: the line for the arch's zip is found among the deb and the script; none or two is refused; a hash
  that differs is refused, with the zip not unpacked;
- the release address: latest, a version, and `YAM_RELEASE_URL`;
- the entitlements for a path: plugin helper, GPU and renderer helpers (and files inside them), the app, a framework,
  a binary in `Resources`; and the order: deeper paths first, the app last;
- the name for the copy moved aside, and the next one when it is taken;
- the three entitlement sets in the script have the keys of `entitlements.mac.local.plist`,
  `entitlements.mac.local-helper.plist` and @electron/osx-sign's plugin default.

`tools/repo-checks/test/installers.test.ts`, on `release.yml`: Windows is built but nothing of it is attached;
`app-installers` attaches nothing; `release-assets` needs it, collects exactly the four files and `SHA256SUMS`, and
attaches only on a tag; the signing secrets stay where they were.

## Proof in guests (`~/setup-logs/guest-rebuild/uat-029/REPORT.md`)

- Mac, a clean clone of `yam-m27-base`, zips made as the release makes them (no identity, so signed ad hoc, packed by
  `ditto` as Forge's zip maker packs them): an older one (0.2.8) and the 0.2.9 one, each with its `SHA256SUMS`,
  downloaded by Safari from a local web server (so quarantined). The script run in Terminal on the older zip: it makes
  the identity (the owner types the password), installs a Yam that opens, and Accessibility and Screen Recording are
  granted. Then a second run on the 0.2.9 zip: no new identity, no password, the previous copy in the Trash, and Yam's
  Access screen still shows both grants.
- A wrong checksum stops the script before anything is installed.
- Ubuntu, a clone of `yam-w5l-ready`: the `.deb` checked with `sha256sum --check --ignore-missing SHA256SUMS`, then
  installed.
- Clean copies for the owner's sitting: `yam-m27-uat-029` with Yam installed by the script, `yam-w5l-uat-029` with the
  `.deb`.

## Version

0.2.9, lockstep PATCH (memory `yam-minor-version-per-delivered-build`), on `claude/jovial-haslett-d58a60` at f23a72c9
(0.2.8).
