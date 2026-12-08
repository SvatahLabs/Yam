# Yam 0.2.11: the release that is pushed, with a .deb for both Linux machines and notes for the release page

Status: **specified 2026-12-07, before the code.** The owner, 2026-12-07, after the 0.2.10 sitting ("Assume both legs
done"): merge and check, "Build both" (the arm64 `.deb`), "Install gitleaks", "Push over HTTPS via gh". 0.2.11 is the
last build before the push; nothing is pushed, tagged or published by this work.

## 1. A .deb for amd64 and for arm64

**Now.** `release.yml`'s `app-installers` matrix has one Linux leg, `ubuntu-latest` (x64), so a release ships only
`yam_<version>_amd64.deb`. The owner's Ubuntu guests are arm64, and so is any Ubuntu on Apple silicon or on an ARM
server; each of the 0.2.9 and 0.2.10 guest checks had to build its own arm64 `.deb`.

**0.2.11.**

- The matrix gains a native arm64 Linux leg, `os: ubuntu-24.04-arm`, `arch: arm64`, built the same way as the x64 one
  (not cross-built, for the same reason as the Intel Mac: `make` stages the CLI with `pnpm deploy`, which installs the
  prebuilt native binaries of the machine it runs on). Its artifact is `app-installers-ubuntu-24.04-arm-arm64`.
- `release-assets` collects exactly one `yam_*_amd64.deb` **and** exactly one `yam_*_arm64.deb` (the `one` check, as
  for the zips), so a release has six files: the two Mac zips, the two `.deb`s, `install-yam-macos.sh` and
  `SHA256SUMS`. `SHA256SUMS` covers the five others and is checked in the job.
- The install words say which `.deb` to take, everywhere they are written: `yam_<version>_amd64.deb` on an Intel or
  AMD machine, `yam_<version>_arm64.deb` on an ARM one, and the command picks it itself:
  `sudo apt install ./yam_*_$(dpkg --print-architecture).deb`. `sha256sum --check --ignore-missing SHA256SUMS` checks
  whichever was downloaded and skips the rest.
- Where: the release notes (§2), `docs/getting-started/computer-control.md` § Install the Yam app, the README's
  install paragraph, `docs/project/signing.md`'s table of what each runner makes.

`ubuntu-24.04-arm` is one of GitHub's standard hosted arm64 runners. GitHub offers them to public repositories; if the
repository is private when the tag is pushed, the leg waits for a runner the plan may not include. Watch the first
tag's run (as for the DMG maker, `uat-029` §6).

## 2. Release notes on GitHub's release page, from the CHANGELOG

**Now.** The release body is a fixed install section in `release.yml`. Nothing says what changed, and the CHANGELOG's
sections since the public 0.2.0 are written for the people who ran each guest check (finding numbers, guest names),
not for someone arriving at the release page.

**0.2.11.**

- **The CHANGELOG's 0.2.11 section opens with a summary of everything since 0.2.0** (0.2.1 to 0.2.11), written for that
  reader: what Yam does now that 0.2.0 did not, how to install it, and what is not there yet. The per-version sections
  stay below, unchanged, and so does 0.2.11's own list.
- **`scripts/release-notes.mjs`** writes the release body: the CHANGELOG section of the version, without its heading
  (GitHub titles the page with the tag), then an **Install** section:
  - **macOS** (Apple silicon or Intel, macOS 13 or newer): the `curl … install-yam-macos.sh | bash` line, and that the
    script checks the app against `SHA256SUMS`, signs it with "Yam Local Signing", an identity it makes once in the
    person's login keychain, and installs it in /Applications, because Yam has no Apple Developer ID; that macOS asks
    once for "Yam Safe Storage" after each update;
  - **Ubuntu** (GNOME on Xorg): the two `.deb`s and the `dpkg --print-architecture` command (§1);
  - **Windows comes later**: it has not been run on a real Windows computer yet.
- The version is the root `package.json`'s. With `--tag <ref>` it refuses unless the tag is `v<version>`. It refuses
  when the CHANGELOG has no section for the version, so a tag pushed without its notes fails the job instead of
  publishing an empty page.
- `release-assets` runs it on every run (a dispatch proves the notes exist before anyone tags) and, on a tag, passes
  the file to the release as `body_path` (§3: in the one call that makes the draft).
  The notes file is written outside `release-assets/`, so it is not attached as a file.

## 3. The tag makes a draft release, and one job attaches everything to it

**Now.** Three jobs each attach their files to the tag's release, the first one to finish creating it, and the release
is public from that moment: `eval-reports` (the reports), `tarballs` (the npm tarballs) and `release-assets` (the
installers, the script, `SHA256SUMS` and the notes). This is the first time any of them runs on GitHub. If one of them
fails, a public release is left with only some of its files, and the README's
`releases/latest/download/install-yam-macos.sh` leads nowhere.

**0.2.11.** The owner, 2026-12-08: "Yes, draft first".

- **Only `release-assets` attaches**, and only on a tag. It waits for `app-installers`, `eval-reports` and `tarballs`,
  downloads their artifacts (`eval-reports` into `reports/`, `tarballs-node-22` into `tarballs/`), and makes one
  `softprops/action-gh-release` call with `release-assets/*`, `reports/*.md` and `tarballs/*.tgz`, with
  `fail_on_unmatched_files: true`. `eval-reports` and `tarballs` upload their artifacts as before and attach nothing.
- **The release is a draft** (`draft: true`): nobody but the repository's writers sees it, and
  `releases/latest` still points at the last published release. The owner checks the files and the notes, then
  presses **Publish release** on GitHub. If any job fails, there is no draft with missing files: the failure is fixed
  and the tag's run repeated.
- `body_path` stays the notes from `scripts/release-notes.mjs`; `append_body` is dropped, because the one call that
  makes the draft also writes its text.
- `SHA256SUMS` still covers the five installer files and the script; the reports and tarballs are not in it.
- `publish` (npm) still needs all four jobs, and still publishes only on a dispatch with `publish: true`.

## 4. Tests

- `tools/repo-checks/test/installers.test.ts`: the matrix has the `ubuntu-24.04-arm` arm64 leg beside `ubuntu-latest`
  x64; `release-assets` collects one of each `.deb` and writes `SHA256SUMS` over the six names; the attach step takes
  `body_path` from the notes and no fixed body. §3: across the whole workflow only `release-assets` has an attach
  step; it needs `app-installers`, `eval-reports` and `tarballs`, downloads the reports and the Node 22 tarballs,
  attaches `release-assets/*`, `reports/*.md` and `tarballs/*.tgz` with `fail_on_unmatched_files: true`, and makes a
  draft (`draft: true`, no `append_body`).
- `tools/repo-checks/test/reports.test.ts`: `eval-reports` uploads the reports as the `eval-reports` artifact, and the
  release's one attach step includes `reports/*.md` (REQ-PKG-4).
- `tools/repo-checks/test/release-notes.test.ts`: run against the repository's CHANGELOG, the notes for the current
  version start with the summary, carry no `## [` heading, and say the install script line, "Yam Local Signing", both
  `.deb` names and `dpkg --print-architecture`, and that Windows comes later; a wrong `--tag`, and a version with no
  section, are refused with a non-zero exit.

## 5. Checked before the push (`~/setup-logs/guest-rebuild/uat-031/`)

- The gate on the head.
- **The packaged app's own Playwright suite** (`apps/desktop/test/*.spec.ts`) on the 0.2.11 Yam Test build, in a macOS
  guest on the guest's own display, never on this Mac's. No guest has run it since 2026-11-11 (59 of 63 then; CA-U06
  fails by design in a guest launched over ssh).
- The 0.2.11 Mac zip (made as the release makes it, ad hoc) installed by the script in a throwaway Mac guest; the arm64
  `.deb` checked against `SHA256SUMS` and installed in a throwaway Ubuntu guest; both guests deleted afterwards.

### Found by the checks, and fixed in 0.2.11

- **`record-in-do.spec.ts` never ran against Yam Test.** It looked for `apps/desktop/out/*/Yam.app` alone, while
  `shell.spec.ts` looks in `out-test` (Yam Test) first. The guest run packaged only `out-test`, as the suites intend, and
  reported "59 passed, 1 failed, 3 skipped"; the three skipped were all of `record-in-do.spec.ts`. Both specs now take
  the build from `apps/desktop/test/packaged-app.ts`; `packaged-app.test.ts` holds the order (`out-test`, then `out`)
  and that neither spec searches on its own. Run again in the guest: 62 passed, 0 skipped.
- **`install-yam-macos.sh` over ssh.** The quick Mac check first ran the script over ssh: the existing identity was
  found, and codesign failed on the first file with `errSecInternalComponent`, because macOS lets codesign use the key
  only where it can ask (a Terminal window on the Mac, the login keychain unlocked). The script said "If macOS asked to
  use the key and it was denied, run this again and choose Always Allow", but nothing had asked. It now names the error
  and says to run it in Terminal on the Mac itself; a behavioural case in `install-script.test.ts` holds both messages.
  The same command typed in Terminal in the guest updated 0.2.10 to 0.2.11 with nothing asked.
- **CA-U06 fails in a guest launched over ssh**, as it did on 2026-11-11, and is not changed: macOS holds the root
  `sshd-session` responsible for Yam Test, which the app cannot name, so it shows its own screen helper; the case's
  oracle, without the developer tools' Python, walks `ps` and expects "Yam Test". It passed on this Mac on 2026-11-11
  (`.local/reports/2026-11-11-agent-mcp-triage-2/triage.md`).

## Out of scope

- Running `release.yml` itself: it runs on the first tag.
- Windows in the release.
- An RPM, a Flatpak or an apt repository.
