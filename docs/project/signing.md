# Signing the app installers

The desktop app's installers come out of `pnpm --filter @svatah/yam-desktop make`
signed or unsigned depending on the environment the command runs in. With no
signing variables set, nothing is signed and the build is exactly the one this
repository made before signing existed. With them set, the macOS app is signed
with a Developer ID and notarized, and the Windows app and installer carry an
Authenticode signature. The test build (`YAM_APP_TEST_BUILD=1`, what the test
suites package) is never signed, whatever the environment holds.

`apps/desktop/forge.config.ts` makes the decision and prints one line saying what
it decided. `tools/repo-checks/test/installers.test.ts` loads that file under each
combination of variables and checks the result.

## What a release builds

The `app-installers` job in `.github/workflows/release.yml` runs on five
machines:

| Runner | Makes |
|---|---|
| `macos-latest` (Apple silicon) | `Yam-<version>-arm64.dmg`, `Yam-darwin-arm64-<version>.zip` |
| `macos-15-intel` | `Yam-<version>-x64.dmg`, `Yam-darwin-x64-<version>.zip` |
| `windows-latest` | `Yam-<version> Setup.exe`, the Squirrel `.nupkg` and `RELEASES`, a `.zip` |
| `ubuntu-latest` | `yam_<version>_amd64.deb` and a `.zip` |
| `ubuntu-24.04-arm` | `yam_<version>_arm64.deb` and a `.zip` |

The Intel build runs on an Intel machine rather than being cross-built. `make`
stages the bundled CLI with `pnpm deploy`, which installs the prebuilt native
binaries for the machine it runs on. `macos-15-intel` is the last Intel image
GitHub provides, and GitHub has said it will be retired in August 2027.

The ZIP stays beside the DMG on macOS. An auto-updater downloads the ZIP, never a
disk image.

After `Make`, the step called `Signed or unsigned` inspects the files that were
made, not the secrets that were set, and writes one line to the log and the job
summary: signed and notarized, signed but not notarized, or unsigned.

## What the owner has to create

### macOS

1. **Membership in the Apple Developer Program**, as an organization, so that the
   certificate names Svatah Labs rather than a person. Enrolling an organization
   needs a D-U-N-S number.
2. **A Developer ID Application certificate.** Only the team's Account Holder can
   create one. In Keychain Access, use Certificate Assistant to request a
   certificate from a certificate authority and save the request to disk. Upload
   it at developer.apple.com under Certificates, choosing *Developer ID
   Application*. Download the certificate and double-click it to install it.
   Then, in Keychain Access, select the certificate *and its private key*, export
   both as a `.p12` file, and set a password. A `.p12` without the private key
   installs, and then cannot sign anything.
3. **The identity's name**, which is what `security find-identity -v -p codesigning`
   prints, for example `Developer ID Application: Svatah Labs (AB12CD34EF)`. The
   ten characters in brackets are the **Team ID**.
4. **Notarization credentials**, one of these two:
   - **An App Store Connect API key (preferred).** In App Store Connect, go to
     Users and Access, then Integrations, then Team Keys, and create a key with
     the *Developer* role. Download the `.p8` file. Apple lets you download it
     once. Note the **Key ID** and the **Issuer ID** shown above the list. The
     key belongs to the team, so it keeps working when a person leaves or
     changes their password.
   - **An Apple ID with an app-specific password.** Create the password at
     account.apple.com under Sign-In and Security. You also need the Team ID.

### Windows

**A code-signing certificate**, organization-validated (OV) or extended
validation (EV), from a certificate authority.

Since June 2023, certificate authorities have issued code-signing certificates
only with the private key on hardware: a USB token or a cloud HSM. A new
certificate can therefore almost never be exported as the `.pfx` file this
configuration reads. The PFX path works for a certificate that already exists as
a file. For a new one, choose one of these instead:

- **Azure Trusted Signing.** Microsoft holds the key, and `signtool` signs
  through a plug-in (`Azure.CodeSigning.Dlib.dll`) with a small JSON file naming
  the account and the certificate profile. This is usually the cheapest route
  for an organization, but it has eligibility rules. Check Microsoft's current
  ones before choosing it. To wire it in, `windowsSign` in `forge.config.ts`
  would drop `certificateFile` and `certificatePassword` and set:
  - `signToolPath`: a Windows SDK `signtool.exe` recent enough to load the
    plug-in;
  - `signWithParams`: `/dlib <path>\Azure.CodeSigning.Dlib.dll /dmdf <path>\metadata.json`;
  - `timestampServer`: `http://timestamp.acs.microsoft.com`;
  - `hashes`: SHA-256 only. `@electron/windows-sign` signs with SHA-1 and then
    SHA-256 by default, and Trusted Signing does not sign SHA-1. It adds the
    `/fd`, `/tr` and `/td` flags itself, so they do not belong in
    `signWithParams`.

  The workflow would need the Azure identity (`AZURE_TENANT_ID`,
  `AZURE_CLIENT_ID`, and a secret or a federated OIDC login) and would install
  the plug-in before `Make`. None of this is implemented, because nothing here
  can test it.
- **A certificate authority's cloud HSM** (DigiCert KeyLocker or SSL.com
  eSigner, for example). Each ships its own `signtool` integration, and it plugs
  into the same `signWithParams` or `hookModulePath` options of
  `@electron/windows-sign`.

Whichever you choose, the same options must reach both the packager, which signs
`Yam.exe` and its DLLs, and the Squirrel maker, which signs `Setup.exe` and
`Update.exe`. `forge.config.ts` already passes one object to both.

## The GitHub secrets

Set these as repository secrets (Settings, then Secrets and variables, then
Actions), or with `gh secret set <NAME>`. A secret the repository does not have
reaches the job as an empty value, and the configuration treats an empty value
as unset. With none of a platform's secrets, that platform's installers come out
unsigned and the verdict step says so. With only some of them, the build stops:
an identity whose certificate was not installed fails at signing, and an
incomplete notarization set fails before packaging starts.

| Secret | What it holds | Reaches |
|---|---|---|
| `APPLE_CERTIFICATE_P12` | The exported `.p12`, base64-encoded: `base64 -i DeveloperID.p12 \| gh secret set APPLE_CERTIFICATE_P12` | the keychain step, macOS only |
| `APPLE_CERTIFICATE_PASSWORD` | The `.p12` file's password | the keychain step, macOS only |
| `APPLE_SIGNING_IDENTITY` | `Developer ID Application: Svatah Labs (<TEAM ID>)` | `Make`, macOS only |
| `APPLE_API_KEY_P8` | The text of the `.p8` file: `gh secret set APPLE_API_KEY_P8 < AuthKey_<KEY ID>.p8` | `Make`, macOS only |
| `APPLE_API_KEY_ID` | The API key's Key ID | `Make`, macOS only |
| `APPLE_API_ISSUER` | The Issuer ID | `Make`, macOS only |
| `APPLE_ID` | The Apple ID's email address (only if you are not using an API key) | `Make`, macOS only |
| `APPLE_APP_SPECIFIC_PASSWORD` | The app-specific password | `Make`, macOS only |
| `APPLE_TEAM_ID` | The Team ID | `Make`, macOS only |
| `WINDOWS_CERTIFICATE_P12` | The `.pfx`, base64-encoded: `[Convert]::ToBase64String([IO.File]::ReadAllBytes("yam.pfx"))` | the certificate step, Windows only |
| `WINDOWS_CERTIFICATE_PASSWORD` | The `.pfx` file's password | `Make`, Windows only |

Set one notarization method, not half of each. If some notarization variables
are set but neither set is complete, the build fails. The alternative would be
an app that is signed but not notarized, which verifies on the build machine and
is then refused on every Mac that downloads it.

The `app-installers` job has no `environment:`. So these secrets must be
repository secrets, not secrets of the `release` environment that the `publish`
job uses.

### Where each secret goes

No secret is set at workflow or job level. A secret set there would also reach
`pnpm install`, and through it every install script in the dependency tree. The
certificate files reach only the step that installs them, and the other
credentials reach only `Make`. Each is narrowed to the runner that uses it, so
the Linux leg holds none of them.

- On macOS, the `.p12` is imported into a temporary keychain with a random
  password. That keychain is added to the search list, its path is passed to
  Forge as `APPLE_KEYCHAIN`, and it is deleted at the end of the job.
- On Windows, the `.pfx` is written to the runner's temporary directory and its
  path is passed as `WINDOWS_CERTIFICATE_FILE`.

## Signing on your own machine

The configuration reads the same names, except that the API key and the Windows
certificate are paths to files:

```bash
# macOS, with the certificate in your login keychain
APPLE_SIGNING_IDENTITY="Developer ID Application: Svatah Labs (AB12CD34EF)" \
APPLE_API_KEY="$HOME/keys/AuthKey_ABC123DEFG.p8" \
APPLE_API_KEY_ID=ABC123DEFG \
APPLE_API_ISSUER=00000000-0000-0000-0000-000000000000 \
pnpm --filter @svatah/yam-desktop make
```

```powershell
# Windows
$env:WINDOWS_CERTIFICATE_FILE = "C:\keys\yam.pfx"
$env:WINDOWS_CERTIFICATE_PASSWORD = "..."
pnpm --filter @svatah/yam-desktop make
```

`APPLE_KEYCHAIN` is optional and names a keychain other than the default search
list. `WINDOWS_TIMESTAMP_SERVER` overrides the timestamp authority, which is
DigiCert's by default.

Notarization uploads the app to Apple and waits. Allow several minutes, and
longer for a first submission.

### Signing with a local identity

Before Apple enrolment, a build can be signed with a certificate made on one Mac,
for example a self-signed "Yam Local Signing" in the login keychain, trusted for
code signing. A stable signature keeps macOS's privacy grants (Accessibility,
Screen Recording, Automation) across rebuilds, which an ad-hoc signature does
not. Such a build is for Macs that trust that certificate, never for release:
Gatekeeper refuses it anywhere else, and it is not notarized.

```bash
APPLE_SIGNING_IDENTITY="Yam Local Signing" pnpm --filter @svatah/yam-desktop make
```

`forge.config.ts` treats any identity that is not "Developer ID Application: …"
as local. A SHA-1 hash counts as the name `security find-identity -v -p
codesigning` gives it, and a hash it does not list counts as Developer ID. A
local build differs from a release in two ways, and only these:

- **Library validation is off.** A self-signed identity has no Team ID. Under the
  hardened runtime, library validation lets a process load only code with its own
  Team ID or Apple's, so a local build with the release's entitlements dies at
  launch, in dyld, refusing its own Electron Framework: "mapping process and
  mapped file (non-platform) have different Team IDs". The app and its plain
  helper get `build/entitlements.mac.local.plist`, which is the release's file
  plus `com.apple.security.cs.disable-library-validation`. The GPU and renderer
  helpers get `build/entitlements.mac.local-helper.plist`, which is their
  default (`allow-jit`) plus the same key. The plugin helper's default already
  has it. A Developer ID build keeps `build/entitlements.mac.plist`, with
  `allow-jit` and `automation.apple-events` and nothing else.
- **@electron/osx-sign does not check the identity first** (`identityValidation:
  false`). It checks with `security find-identity -v`, the basic X.509 policy,
  which a certificate trusted for code signing alone does not pass ("No identity
  found for signing."). `codesign` still refuses an identity it cannot find.

Check it as a release is checked (below), except that `Authority=` is the local
certificate, there is no `TeamIdentifier`, the entitlements include
`disable-library-validation`, and `spctl` refuses it. Its designated requirement
names the certificate: `certificate root = H"<SHA-1>"`.

### A release, signed on the person's Mac (0.2.9)

Without a Developer ID, a release ships the macOS app zip as the build left it
(signed ad hoc) and `scripts/install-yam-macos.sh`, which does this route on the
person's own Mac: it checks the zip against the release's `SHA256SUMS`, makes
"Yam Local Signing" in a keychain of its own if it is not there (`/usr/bin/openssl`,
`security import -x -T /usr/bin/codesign`, then `security add-trusted-cert -p
codeSign`, where macOS asks for their password), signs inside out with the
local entitlements as Forge does (the plugin helper keeps @electron/osx-sign's
default), verifies, clears the quarantine mark from that app, and installs it in
/Applications. A re-run signs the next release with the same certificate, so
macOS keeps Yam's grants. Trusted for code signing only, the certificate is
named in the designated requirement as `certificate leaf = H"<SHA-1>"` rather
than the `certificate root` above; both pin the same certificate. `tools/repo-checks/test/install-script.test.ts` holds
the script's entitlements to the files here, and
`docs/spec/computer-control/release-0.2.9.md` says what it does step by step.

#### The signing keychain (0.2.16)

macOS records Yam's permissions against `com.svatah.yam` and that certificate.
Up to 0.2.15 the script imported the key into the login keychain with a standing
permission for `codesign`, so any program running as the person could sign a
bundle of its own as `com.svatah.yam` and get a screen picture as Yam (measured
2026-12-23 on macOS 27.2.1). From 0.2.16 the key is in
`~/Library/Keychains/yam-signing.keychain-db`:

- `security create-keychain`, `unlock-keychain` and `set-key-partition-list` ask
  for the passphrase themselves, on `/dev/tty`. The script never reads it and no
  command line carries it.
- The keychain is on the user's search list and unlocked only from
  `ensure_identity` to the end of `verify_app`; `close_signing_keychain` locks
  it and restores the list, and `main`'s `EXIT` trap runs it again. Its settings
  lock it on sleep and after 300 seconds.
- The script never asks a locked keychain anything: on macOS 27.2.1 even
  `security show-keychain-info` on a locked keychain opens macOS's unlock
  prompt.
- The first run that finds no signing keychain makes a new identity, because
  the old key was imported with `-x` and cannot be moved. After the new app is
  installed it deletes the old identity from the login keychain
  (`security delete-identity -Z`, which asks nothing) and runs
  `tccutil reset All com.svatah.yam`.

Measured on macOS 27.2.1 (2026-12-27), first with a test identity, then with
the script's own functions run in a Terminal window with their input on a pipe,
as under `curl … | bash`, and a made-up passphrase fed to the terminal:

- `security create-keychain` asks "password for new keychain:" and "retype
  password for new keychain:" on the terminal; `set-key-partition-list` asks
  "(deprecated) password to unlock <keychain>:"; at an update
  `unlock-keychain` asks "password to unlock <keychain>:". Three questions the
  first time, one at each update.
- Unlocked in that login session, `codesign --keychain` signs and asks nothing.
  Locked, it is held by macOS's unlock prompt and signs nothing. An ssh shell
  cannot use the key either way (`errSecInternalComponent`).
- After `close_signing_keychain` the search list is as it was, and a `codesign`
  that names the keychain is held again.
- The keychain locked itself after its timer.
- `security delete-identity` removed the old identity from the login keychain
  and asked nothing.

Not measured: trusting the new certificate (that asks for the login password in
a window) and the install from end to end with it; what macOS shows for Yam's
permissions after the change of certificate; macOS 15 and 26. `codesign
--keychain` also found the identity with the keychain off the search list on
27.2.1; the script lists it all the same while it signs, which is the known way
on every macOS.

What this does not cover: the unlocked state belongs to the whole login session,
so for the minute an install signs, a program already running there can sign
with the key too. A person who types the passphrase into a prompt they did not
start gives the key away. And the keychain file is protected by the passphrase
alone, so a weak one can be guessed from a copy of the file.

A developer's own build under a local identity (`APPLE_SIGNING_IDENTITY`) still
takes the identity from wherever the developer keeps it; `APPLE_KEYCHAIN` names
a keychain other than the login one.

### The app's own Node starts only for Yam (0.2.15)

Yam.app carries a Node.js, `Contents/Resources/yam/node`, which runs Yam's
service and its broker. It is inside the bundle and signed with it, so macOS
takes it for part of Yam. Until 0.2.15 any program running as you could start
that file in a way that makes the new process answer to macOS for itself, and
macOS then answered its Screen Recording requests as Yam: with Screen Recording
on for Yam, a script given to that Node could capture your screen without Yam
deciding anything.

From 0.2.15 the file is signed with a **launch constraint** on its responsible
process, `apps/desktop/build/launch-constraint.node.plist`:

```xml
<key>signing-identifier</key>
<string>com.svatah.yam</string>
```

macOS starts the file only when the process responsible for it is signed with
that identifier, which is Yam.app. Started from anywhere else it is killed
before it runs a line, and a shell prints `Killed: 9`. Both signing routes add
it, for this file and no other: `forge.config.ts` (`--launch-constraint-responsible`
in `optionsForFile`) under a local identity and under Developer ID, and
`scripts/install-yam-macos.sh` on the person's Mac, which also stops the install
if the signed file shows no constraint.

**The second Node.** A terminal and an agent still need a Node to run `yam`
and Yam's MCP server, and they are not Yam.app. So a macOS app carries a second
copy of the same Node.js, compressed, as `Contents/Resources/yam/runtime-node.gz`
with its SHA-256 beside it. Yam unpacks it to
`~/Library/Application Support/Yam/runtime/node` when it is missing or differs:
the app at start, the install script after an install, and `yam setup refresh`
from a terminal. Unpacked it is Node.js's own build with Node.js's own signature,
so it is not Yam to macOS and holds none of Yam's permissions. `~/.local/bin/yam`
and the script Claude Code is registered with,
`~/Library/Application Support/Yam/bin/yam-mcp`, run that one. Yam.app starts
nothing from that folder, ever: what Yam.app starts is answered for as Yam.
Staging refuses a Node.js whose own signature is not valid as it stands
(`scripts/lib/stage-node.mjs`), and neither signing route constrains the app's
Node in an app that carries no second one.

Check it by hand:

```bash
node=/Applications/Yam.app/Contents/Resources/yam/node

# "Launch Constraints:" and, under it, "Has Responsible Launch Constraints".
codesign -d --verbose=4 "$node" 2>&1 | grep -A2 "Launch Constraints"

# From a terminal it does not start: "Killed: 9", exit status 137.
"$node" --version; echo "exit $?"

# The kernel says why: "AMFI: Launch Constraint Violation (enforcing) ...
# (Constraint not matched) launching proc ...: .../Resources/yam/node".
/usr/bin/log show --last 2m --predicate 'eventMessage CONTAINS "Launch Constraint Violation"'

# The second Node runs, and is Node.js's own: "Authority=Developer ID Application: Node.js Foundation".
"$HOME/Library/Application Support/Yam/runtime/node" --version
codesign -dv --verbose=2 "$HOME/Library/Application Support/Yam/runtime/node" 2>&1 | grep Authority
```

What this was measured on, and what it leaves open:

- Measured by hand on macOS 27.2.1, under a local identity, before it was built
  in: a Terminal window, an `ssh` shell, a launcher that gives up responsibility
  for its child and a launchd job were each killed at launch, and Yam's own
  service and broker ran. Not yet measured: a Developer ID build, and macOS 14,
  15 and 26.
- **macOS 13** has no such option in `codesign`. The install script signs the
  Node without the constraint there and says so; the earlier behaviour stands
  on macOS 13.
- **An ad-hoc build** (no identity, the build CI makes and a release ships as
  its zip) is constrained only with `YAM_ADHOC_NODE_CONSTRAINT=1`, until a run
  shows macOS honours a constraint under an ad-hoc signature. The install
  script signs that zip again on the person's Mac, with the constraint. The
  test build (`YAM_APP_TEST_BUILD=1`) is never constrained: its bundle id is not
  Yam's.
- **The local signing key.** A program running as you that can use "Yam Local
  Signing" can sign the Node again without the constraint, or sign something
  else as Yam. The constraint does not close that; it is a separate, open item.

### The capture helper

`Yam.app/Contents/Helpers/yam-capture` is the app's one compiled program. It
records a few seconds of listed windows for live view, which is not offered yet
(source in `apps/desktop/native/yam-capture`, built for arm64 and x86_64 by
`scripts/build-capture-helper.mjs`, which `pnpm --filter @svatah/yam-desktop
package` and `make` run before Forge). Both signers sign it before the app, with
the hardened runtime and a set of entitlements of its own,
`build/entitlements.mac.capture.plist`, under every identity. That set is empty,
and the file says why each of the app's keys is left out. It keeps library
validation on under a local identity too, because it loads only Apple's
libraries.

- Its identifier is `com.svatah.yam.capture`, from the Info.plist linked into the
  file, so neither signer has to name it. It is not the app's identifier on
  purpose.
- Forge copies it in with `afterCopyExtraResources`, after the packager has
  renamed the app and before it signs. `optionsForFile` matches
  `…/Contents/Helpers/yam-capture` first.
- `scripts/install-yam-macos.sh` answers `capture` for that path
  (`entitlements_kind`) and signs it with `plist_for capture`. The file is
  universal: `file` lists such a file once and then once for each architecture,
  and `signing_order` skips those extra lines, which are not paths.
- It carries the same launch constraint as the app's own Node
  (`build/launch-constraint.node.plist`), so on macOS 14 and newer it is meant
  to start only for a process signed as Yam. Without it another program could
  start it, and one that gives up responsibility for its child was answered by
  macOS as Yam (measured on macOS 27.2.1). It needs no second copy outside the
  bundle. Both signers check it after signing. That macOS refuses the helper to
  another program has still to be measured in a guest; it has been for the Node.
- An ad-hoc build constrains it with the Node, on
  `YAM_ADHOC_NODE_CONSTRAINT=1`: after `--deep`, which signs what is in
  `Helpers` again without it, and then the app is sealed once more.

Check it on an installed copy:

```bash
codesign -dv --verbose=2 /Applications/Yam.app/Contents/Helpers/yam-capture
codesign -d --entitlements - /Applications/Yam.app/Contents/Helpers/yam-capture
```

`Identifier=com.svatah.yam.capture`, `flags=…(runtime)`, the same `Authority=`
as the app, and an empty entitlement dictionary.

## Checking a signed build

### macOS

```bash
app=apps/desktop/out/Yam-darwin-arm64/Yam.app

# The signature is valid, covers every nested binary, and has nothing extra.
codesign --verify --deep --strict --verbose=2 "$app"

# Who signed it: Authority=Developer ID Application: ..., a TeamIdentifier,
# a Timestamp, and flags=0x10000(runtime), which is the hardened runtime.
codesign -dv --verbose=4 "$app"

# The entitlements: allow-jit and automation.apple-events, and nothing else.
codesign -d --entitlements - "$app"

# What Gatekeeper will say: "accepted  source=Notarized Developer ID".
spctl -a -vv -t exec "$app"

# The notarization ticket is stapled, so the check works offline.
xcrun stapler validate "$app"
```

The DMG is signed with the same identity, and `codesign -dv Yam-<version>-arm64.dmg`
shows it. The DMG itself is not notarized: the app inside it is the notarized,
stapled part, and Gatekeeper checks that app when it is first opened. So
`spctl -a -t open --context context:primary-signature Yam-<version>-arm64.dmg`
reports `Unnotarized Developer ID`, and that is expected.

If notarization fails, `xcrun notarytool log <submission id>` prints Apple's
reasons, file by file. Apple rejects a bundle that contains any unsigned Mach-O
file, a binary without the hardened runtime, or a signature without a secure
timestamp.

### Windows

```powershell
# From a Windows SDK command prompt. /pa uses the Authenticode policy.
signtool verify /pa /v "apps\desktop\out\make\squirrel.windows\x64\Yam-0.2.0 Setup.exe"
signtool verify /pa /v "apps\desktop\out\Yam-win32-x64\Yam.exe"

# Or, without the SDK:
Get-AuthenticodeSignature "apps\desktop\out\make\squirrel.windows\x64\Yam-0.2.0 Setup.exe"
```

A good result names the certificate's subject and a timestamp. Without the
timestamp, the signature stops being valid when the certificate expires.

### Checking the signing walk without a certificate

`codesign` accepts `-` as an ad-hoc identity. That is enough to check that
`@electron/osx-sign` can walk and sign everything in the bundle, including the
bundled CLI in `Contents/Resources/yam`, and that `codesign --verify --deep
--strict` accepts the result.

An ad-hoc-signed app with the hardened runtime does not launch, though. Library
validation requires every framework to have the app's Team ID, and ad-hoc
signatures have none. To launch one for a test, sign it as a local identity is
signed (above): `build/entitlements.mac.local.plist` and
`build/entitlements.mac.local-helper.plist` add
`com.apple.security.cs.disable-library-validation`. Never add it to the file
the release uses.

## What an unsigned build looks like to a person

### macOS

Electron's binaries carry an ad-hoc signature. That is enough for an Apple
silicon Mac to run the app, but not enough for Gatekeeper to accept a copy that
was downloaded.

- **macOS 15 and later:** opening the app shows a dialog saying Apple could not
  verify that it is free of malware, with *Done* and *Move to Trash*. To open it,
  go to System Settings, then Privacy & Security, and click *Open Anyway* next to
  the message about Yam. This needs an administrator's password.
- **macOS 13 and 14:** Control-click the app, choose *Open*, then choose *Open*
  again in the dialog.
- **From a terminal, on any version:** `xattr -dr com.apple.quarantine /Applications/Yam.app`.

A build that is signed but not notarized gets the same dialog. Gatekeeper looks
for notarization, not only for a signature.

Unsigned builds also lose privacy permissions on every update. macOS records
the Accessibility, Screen Recording and Automation grants against the app's
code signature. An ad-hoc signature changes with every build, so each new
unsigned version asks again, and the old entries stay in System Settings under
the same name. A Developer ID-signed app keeps its grants across updates,
because the requirement macOS records names the team and the bundle ID.

### Windows

Running an unsigned `Setup.exe` that was downloaded shows Microsoft Defender
SmartScreen's *Windows protected your PC* dialog with *Unknown publisher*. To
continue, click *More info*, then *Run anyway*. A browser may first warn that the
file is not commonly downloaded.

Signing replaces *Unknown publisher* with the organization's name. SmartScreen
reputation builds over downloads, so even a signed installer from a new
certificate can show the warning for a while after its first release.

### Linux

The `.deb` and `.zip` are not signed. `apt` and `dpkg` do not check signatures on
a `.deb` installed from a file, so nothing changes for the person installing it.
