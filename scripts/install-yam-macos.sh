#!/bin/bash
#
# Install Yam on this Mac from a GitHub release, signed by an identity made on
# this Mac (docs/spec/computer-control/release-0.2.9.md).
#
#   curl -fsSL https://github.com/SvatahLabs/Yam/releases/latest/download/install-yam-macos.sh | bash
#   bash install-yam-macos.sh [Yam-darwin-<arch>-<version>.zip]
#
# Yam has no Developer ID, so a release's app is signed ad hoc. macOS would
# refuse to open it once downloaded, and would ask for Accessibility and Screen
# Recording again after every update. This script checks the release's zip
# against the release's SHA256SUMS, signs the app with "Yam Local Signing", a
# code-signing identity it makes once, removes the download's quarantine mark
# from that app, and moves it to /Applications. Every later install is signed
# by the same identity, so macOS keeps the grants.
#
# The identity's key is in a keychain of its own, yam-signing.keychain-db, which
# is locked except while an install signs: each install asks for its passphrase,
# here in Terminal (BN-2). Before 0.2.16 the key was in the login keychain, where
# any program you run could sign as Yam with it; the first install from 0.2.16
# on replaces it, and macOS asks for Yam's permissions once more.
#
# Settings, all optional:
#   YAM_VERSION=0.2.9      a release other than the latest
#   YAM_RELEASE_URL=<url>  a folder holding the release's files, instead of GitHub
#   YAM_INSTALL_DIR=<dir>  instead of /Applications
#   YAM_SIGNING_KEYCHAIN=<file>  instead of ~/Library/Keychains/yam-signing.keychain-db
#
# Runs on macOS's own bash (3.2) and tools. Every command is in a function and
# the last line runs `main`, so `curl … | bash` runs nothing until the whole
# script has arrived; questions are read from /dev/tty, never from the pipe.

YAM_REPOSITORY_URL="https://github.com/SvatahLabs/Yam"
YAM_IDENTITY_NAME="Yam Local Signing"
YAM_BUNDLE_ID="com.svatah.yam"
YAM_MIN_MACOS="13"

YAM_WORK=""

say() { printf '%s\n' "$*"; }
step() { printf '\n==> %s\n' "$*"; }
fail() {
  printf '\nYam was not installed: %s\n' "$*" >&2
  exit 1
}

# ---------------------------------------------------------------------------
# Pure parts (tools/repo-checks/test/install-script.test.ts)
# ---------------------------------------------------------------------------

# The release's name for this Mac's architecture: `uname -m`, and whether the
# shell runs under Rosetta (`sysctl.proc_translated`), which still means an
# Apple silicon Mac.
yam_arch() {
  local machine="$1" translated="${2:-0}"
  case "$machine" in
    arm64) echo arm64 ;;
    x86_64) if [ "$translated" = "1" ]; then echo arm64; else echo x64; fi ;;
    *) return 1 ;;
  esac
}

# Where the release's files are, without a trailing slash.
release_base() {
  if [ -n "${YAM_RELEASE_URL:-}" ]; then
    printf '%s\n' "${YAM_RELEASE_URL%/}"
  elif [ -n "${YAM_VERSION:-}" ]; then
    printf '%s/releases/download/v%s\n' "$YAM_REPOSITORY_URL" "${YAM_VERSION#v}"
  else
    printf '%s/releases/latest/download\n' "$YAM_REPOSITORY_URL"
  fi
}

# The line of SHA256SUMS for this architecture's app zip, as "<sha256> <name>".
# Exactly one, or it fails saying why.
zip_line() {
  local sums="$1" arch="$2" lines count
  lines="$(sed -e 's/\r$//' "$sums" | grep -E "^[0-9a-fA-F]{64} [ *]Yam-darwin-${arch}-[0-9][0-9A-Za-z.+-]*\.zip$" || true)"
  if [ -z "$lines" ]; then count=0; else count="$(printf '%s\n' "$lines" | wc -l | tr -d ' ')"; fi
  if [ "$count" != "1" ]; then
    echo "SHA256SUMS names $count Yam zips for $arch, not one." >&2
    return 1
  fi
  printf '%s\n' "$lines" | awk '{ name = $2; sub(/^\*/, "", name); print tolower($1), name }'
}

# The version in a zip's name: Yam-darwin-arm64-0.2.9.zip -> 0.2.9.
zip_version() {
  local name
  name="$(basename "$1")"
  name="${name%.zip}"
  printf '%s\n' "${name#Yam-darwin-*-}"
}

# The architecture in a zip's name: Yam-darwin-arm64-0.2.9.zip -> arm64.
zip_arch() {
  local name
  name="$(basename "$1")"
  name="${name#Yam-darwin-}"
  printf '%s\n' "${name%%-*}"
}

# Which entitlements a path inside the app is signed with, as Forge signs a
# build with a local identity (apps/desktop/forge.config.ts, macSigning).
#
# `node` is the app's own Node, the one file signed with a launch constraint
# (BN-1, 2026-12-23): another program running as the person could start it so
# that it answered to macOS for itself, and macOS then answered its Screen
# Recording requests as Yam. With the constraint macOS starts it only when the
# process responsible for it is signed as Yam. It takes the app's entitlements.
#
# `capture` is the capture helper, which gets a set of its own, an empty one,
# and the same launch constraint: it takes pictures under Yam's Screen Recording.
entitlements_kind() {
  case "$1" in
    "/Contents/Helpers/yam-capture") echo capture ;;
    "/Contents/Resources/yam/node") echo node ;;
    *"(Plugin).app"*) echo plugin ;;
    *"(GPU).app"* | *"(Renderer).app"*) echo helper ;;
    *) echo app ;;
  esac
}

# Paths on stdin, deepest first (codesign signs nested code before what holds
# it), ties in a fixed order.
by_depth() {
  awk '{ depth = gsub("/", "/"); print depth "\t" $0 }' | sort -t "$(printf '\t')" -k1,1nr -k2 | cut -f2-
}

# The hashes of the valid identities called exactly $1, from
# `security find-identity -v -p codesigning` on stdin.
identities_named() {
  local name="$1"
  awk -v want="\"$name\"" '
    $1 ~ /^[0-9]+\)$/ && length($2) == 40 && $2 ~ /^[0-9A-Fa-f]+$/ {
      rest = $0
      sub(/^[^"]*/, "", rest)
      if (rest == want) print toupper($2)
    }'
}

# A name in $1 (the Trash) for the copy of Yam moved aside: "Yam 0.2.8.app",
# else "Yam 0.2.8 2.app", "Yam 0.2.8 3.app", ...
aside_name() {
  local dir="$1" version="$2" name n=2
  name="Yam ${version}.app"
  while [ -e "$dir/$name" ]; do
    name="Yam ${version} ${n}.app"
    n=$((n + 1))
  done
  printf '%s\n' "$name"
}

# The entitlements, the same keys as apps/desktop/build/entitlements.mac.local.plist,
# entitlements.mac.local-helper.plist, @electron/osx-sign's plugin default and
# entitlements.mac.capture.plist, which has none and says why;
# and `constraint`, the launch constraint for the app's own Node and the capture helper, the same file
# as apps/desktop/build/launch-constraint.node.plist: the process responsible
# for each must be signed with Yam's identifier.
plist_for() {
  case "$1" in
    capture)
      cat <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
  <dict/>
</plist>
PLIST
      ;;
    constraint)
      cat <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
  <dict>
    <key>signing-identifier</key>
    <string>com.svatah.yam</string>
  </dict>
</plist>
PLIST
      ;;
    app)
      cat <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
  <dict>
    <key>com.apple.security.cs.allow-jit</key>
    <true/>
    <key>com.apple.security.automation.apple-events</key>
    <true/>
    <key>com.apple.security.cs.disable-library-validation</key>
    <true/>
  </dict>
</plist>
PLIST
      ;;
    helper)
      cat <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
  <dict>
    <key>com.apple.security.cs.allow-jit</key>
    <true/>
    <key>com.apple.security.cs.disable-library-validation</key>
    <true/>
  </dict>
</plist>
PLIST
      ;;
    plugin)
      cat <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
  <dict>
    <key>com.apple.security.cs.allow-unsigned-executable-memory</key>
    <true/>
    <key>com.apple.security.cs.disable-library-validation</key>
    <true/>
  </dict>
</plist>
PLIST
      ;;
    *) return 1 ;;
  esac
}

# ---------------------------------------------------------------------------
# Talking to the person
# ---------------------------------------------------------------------------

has_tty() { [ -t 1 ] && { : </dev/tty; } 2>/dev/null; }

# Waits for Return when someone is there to press it.
press_return() {
  if has_tty; then
    printf '%s' "${1:-Press Return to go on, or Control-C to stop.} " >/dev/tty
    read -r _ </dev/tty || true
  fi
}

# ---------------------------------------------------------------------------
# The steps
# ---------------------------------------------------------------------------

check_mac() {
  [ "$(uname -s)" = "Darwin" ] || fail "this script is for macOS. On Linux, install the .deb from the release."
  local major
  major="$(sw_vers -productVersion | cut -d. -f1)"
  [ "$major" -ge "$YAM_MIN_MACOS" ] 2>/dev/null || fail "Yam needs macOS $YAM_MIN_MACOS or newer; this Mac has $(sw_vers -productVersion)."
  local tool
  for tool in curl shasum ditto codesign security /usr/bin/openssl xattr /usr/libexec/PlistBuddy file gunzip; do
    command -v "$tool" >/dev/null 2>&1 || fail "$tool is missing, and it is part of macOS."
  done
}

this_arch() {
  yam_arch "$(uname -m)" "$(sysctl -n sysctl.proc_translated 2>/dev/null || echo 0)" ||
    fail "this Mac's architecture, $(uname -m), has no Yam build."
}

fetch() {
  local url="$1" out="$2"
  case "$url" in
    https://*) curl -fsSL --retry 2 --proto-redir '=https' -o "$out" "$url" </dev/null ;;
    *) curl -fsSL --retry 2 -o "$out" "$url" </dev/null ;;
  esac
}

# Sets ZIP to the checked zip, ZIP_NAME and VERSION. $1 is a zip the person gave, or empty.
get_checked_zip() {
  local given="$1" arch="$2" sums="$YAM_WORK/SHA256SUMS" line want_hash want_name have_hash
  if [ -n "$given" ]; then
    [ -f "$given" ] || fail "there is no file at $given."
    case "$(basename "$given")" in
      Yam-darwin-*-*.zip) ;;
      *) fail "$(basename "$given") is not a Yam zip for macOS (Yam-darwin-<arch>-<version>.zip)." ;;
    esac
    [ "$(zip_arch "$given")" = "$arch" ] || fail "$(basename "$given") is for $(zip_arch "$given"), and this Mac is $arch."
    local beside
    beside="$(cd "$(dirname "$given")" && pwd)"
    if [ -f "$beside/SHA256SUMS" ]; then
      step "Checking $(basename "$given") against the SHA256SUMS beside it"
      cp "$beside/SHA256SUMS" "$sums"
    elif [ -f "$beside/SHA256SUMS.txt" ]; then
      step "Checking $(basename "$given") against the SHA256SUMS.txt beside it"
      cp "$beside/SHA256SUMS.txt" "$sums"
    else
      [ -n "${YAM_VERSION:-}" ] || YAM_VERSION="$(zip_version "$given")"
      step "Downloading the release's checksums ($(release_base)/SHA256SUMS)"
      fetch "$(release_base)/SHA256SUMS" "$sums" || fail "could not download SHA256SUMS from $(release_base)."
    fi
  else
    step "Downloading the release's checksums ($(release_base)/SHA256SUMS)"
    fetch "$(release_base)/SHA256SUMS" "$sums" || fail "could not download SHA256SUMS from $(release_base)."
  fi

  line="$(zip_line "$sums" "$arch" 2>&1)" || fail "$line"
  want_hash="${line%% *}"
  want_name="${line#* }"

  if [ -n "$given" ]; then
    [ "$(basename "$given")" = "$want_name" ] || fail "SHA256SUMS is for $want_name, not $(basename "$given")."
    ZIP="$given"
  else
    step "Downloading $want_name"
    ZIP="$YAM_WORK/$want_name"
    fetch "$(release_base)/$want_name" "$ZIP" || fail "could not download $want_name from $(release_base)."
  fi

  have_hash="$(shasum -a 256 "$ZIP" | awk '{ print tolower($1) }')"
  if [ "$have_hash" != "$want_hash" ]; then
    fail "$want_name does not match the release's checksum (it is $have_hash, SHA256SUMS says $want_hash). The download is broken or not the release's; nothing was changed."
  fi
  say "$want_name matches SHA256SUMS ($want_hash)."
  ZIP_NAME="$want_name"
  VERSION="$(zip_version "$want_name")"
}

# Sets APP to the unpacked Yam.app.
unpack() {
  step "Unpacking $ZIP_NAME"
  mkdir -p "$YAM_WORK/unpacked"
  ditto -x -k "$ZIP" "$YAM_WORK/unpacked" || fail "could not unpack $ZIP_NAME."
  APP="$YAM_WORK/unpacked/Yam.app"
  [ -d "$APP" ] || fail "$ZIP_NAME does not hold Yam.app."
  local id
  id="$(/usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "$APP/Contents/Info.plist" 2>/dev/null || true)"
  [ "$id" = "$YAM_BUNDLE_ID" ] || fail "the app in $ZIP_NAME is \"$id\", not Yam ($YAM_BUNDLE_ID)."
}

login_keychain() {
  local kc
  kc="$(security login-keychain 2>/dev/null </dev/null | sed -e 's/^[[:space:]]*"//' -e 's/"[[:space:]]*$//')"
  [ -n "$kc" ] && [ -f "$kc" ] || fail "macOS could not find your login keychain."
  printf '%s\n' "$kc"
}

# Where Yam's signing identity is kept: a keychain of its own, which is locked
# except while an install signs (BN-2). In the login keychain any program you
# run could sign as Yam with it, at any time and without a question.
signing_keychain() {
  printf '%s\n' "${YAM_SIGNING_KEYCHAIN:-$HOME/Library/Keychains/yam-signing.keychain-db}"
}

# Runs a command that asks its own question on the terminal. The passphrase is
# asked for by macOS's security tool, there: this script never reads or holds it,
# and no command line carries it.
on_tty() { "$@" </dev/tty; }

# The valid "Yam Local Signing" identities of one keychain ($1, or the signing keychain).
valid_identities() {
  local listing kc="${1:-$KEYCHAIN}"
  listing="$(security find-identity -v -p codesigning "$kc" 2>&1 </dev/null)" ||
    fail "could not read the keychain $kc: $listing"
  printf '%s\n' "$listing" | identities_named "$YAM_IDENTITY_NAME"
}

# A certificate called exactly "Yam Local Signing" in the signing keychain, valid or not.
certificate_exists() {
  security find-certificate -a -c "$YAM_IDENTITY_NAME" "$KEYCHAIN" 2>/dev/null </dev/null |
    grep -qF "\"labl\"<blob>=\"$YAM_IDENTITY_NAME\""
}

trust_certificate() {
  local pem="$1"
  security add-trusted-cert -p codeSign -k "$KEYCHAIN" "$pem" </dev/null ||
    fail "macOS did not trust \"$YAM_IDENTITY_NAME\" for code signing (the password was not given, or it was refused). Run this again to retry."
}

# The user's keychain search list becomes the lines of $1, then any further
# names. Never an empty list: that would take the login keychain off it.
set_search_list() {
  local list="$1" path
  local -a all=()
  shift
  while IFS= read -r path; do
    if [ -n "$path" ]; then all+=("$path"); fi
  done <<LIST
$list
LIST
  [ "${#all[@]}" -gt 0 ] || return 0
  security list-keychains -d user -s "${all[@]}" "$@" >/dev/null </dev/null
}

# codesign finds an identity only in a keychain on the search list, so the
# signing keychain is put there for the time of the signing and taken off again:
# a locked keychain left on the list makes other programs ask for its passphrase.
open_signing_keychain() {
  SEARCH_LIST="$(security list-keychains -d user 2>/dev/null </dev/null |
    sed -e 's/^[[:space:]]*"//' -e 's/"[[:space:]]*$//' | grep -vxF "$KEYCHAIN" || true)"
  [ -n "$SEARCH_LIST" ] || SEARCH_LIST="$LOGIN_KEYCHAIN"
  SIGNING_KEYCHAIN_OPEN=1
  set_search_list "$SEARCH_LIST" "$KEYCHAIN" ||
    fail "could not put Yam's signing keychain on your keychain search list."
}

# Locks the signing keychain and takes it off the search list. Run as soon as
# the app is signed and checked, and again by main's trap however it ends.
close_signing_keychain() {
  [ "${SIGNING_KEYCHAIN_OPEN:-}" = 1 ] || return 0
  SIGNING_KEYCHAIN_OPEN=""
  security lock-keychain "$KEYCHAIN" >/dev/null 2>&1 </dev/null || true
  set_search_list "$SEARCH_LIST" || true
}

unlock_signing_keychain() {
  local try
  say "Yam's signing key is in a keychain of its own, which is locked: $KEYCHAIN"
  say "Type its passphrase to sign this Yam. Nothing shows as you type."
  for try in 1 2 3; do
    on_tty security unlock-keychain "$KEYCHAIN" && return 0
    say "That did not unlock it."
  done
  close_signing_keychain
  fail "the signing keychain stayed locked. If the passphrase is lost, move $KEYCHAIN to the Trash and run this again: Yam is then signed with a new key, and macOS will ask for Yam's permissions once more."
}

make_signing_keychain() {
  say "Yam is signed on this Mac, by a certificate made for that: \"$YAM_IDENTITY_NAME\"."
  say "Its key is kept in a keychain of its own, $KEYCHAIN,"
  say "which is locked except while an install signs. With it locked, no other program can sign as Yam."
  say ""
  say "Now choose a passphrase for that keychain, and type it twice. Nothing shows as you type."
  say "You will type it again at every update of Yam. It is asked for here in Terminal, by macOS's"
  say "own security tool; a window that asks for it at any other time is not Yam's install."
  on_tty security create-keychain "$KEYCHAIN" ||
    fail "the signing keychain was not made (the two passphrases did not match, or it was stopped). Run this again."
  security set-keychain-settings -l -u -t 300 "$KEYCHAIN" </dev/null ||
    fail "could not set the signing keychain to lock itself."
}

make_identity() {
  local dir="$YAM_WORK/identity" pass
  say ""
  say "Making \"$YAM_IDENTITY_NAME\". It is made once; its private key cannot be exported, and it is trusted"
  say "for code signing by you only. Later installs use it again, so macOS keeps Yam's permissions."
  say "Two more questions follow. First the keychain's passphrase once more, here, so that signing asks"
  say "nothing: macOS words that one \"(deprecated) password to unlock\", and it is the right question."
  say "Then macOS asks for your login password in a window, to trust the certificate for code signing."
  (
    umask 077
    mkdir -p "$dir"
    cat >"$dir/certificate.cnf" <<CNF
[req]
distinguished_name = dn
x509_extensions = ext
prompt = no
[dn]
CN = $YAM_IDENTITY_NAME
[ext]
basicConstraints = critical, CA:false
keyUsage = critical, digitalSignature
extendedKeyUsage = critical, codeSigning
subjectKeyIdentifier = hash
CNF
    pass="$(/usr/bin/openssl rand -hex 24)"
    /usr/bin/openssl req -x509 -newkey rsa:2048 -sha256 -days 3650 -nodes \
      -config "$dir/certificate.cnf" -keyout "$dir/key.pem" -out "$dir/certificate.pem" >/dev/null 2>&1 </dev/null &&
      /usr/bin/openssl pkcs12 -export -inkey "$dir/key.pem" -in "$dir/certificate.pem" \
        -name "$YAM_IDENTITY_NAME" -passout "pass:$pass" -out "$dir/identity.p12" >/dev/null 2>&1 </dev/null &&
      security import "$dir/identity.p12" -k "$KEYCHAIN" -f pkcs12 -P "$pass" -x -T /usr/bin/codesign >/dev/null </dev/null
  ) || {
    rm -rf "$dir"
    fail "could not make \"$YAM_IDENTITY_NAME\" in the signing keychain."
  }
  rm -f "$dir/key.pem" "$dir/identity.p12"
  on_tty security set-key-partition-list -S apple-tool:,apple:,codesign: -s "$KEYCHAIN" >/dev/null ||
    fail "the key of \"$YAM_IDENTITY_NAME\" was not opened to codesign (the passphrase was not given, or it was wrong). Move $KEYCHAIN to the Trash and run this again."
  trust_certificate "$dir/certificate.pem"
  rm -rf "$dir"
}

# Sets IDENTITY to the SHA-1 of the one valid "Yam Local Signing" in the signing
# keychain, which it leaves unlocked and on the search list: close_signing_keychain
# undoes both. OLD_IDENTITY is what the login keychain still holds from before
# 0.2.16, and IDENTITY_IS_NEW says this run made the identity.
ensure_identity() {
  step "Finding \"$YAM_IDENTITY_NAME\""
  local found count
  KEYCHAIN="$(signing_keychain)"
  LOGIN_KEYCHAIN="$(login_keychain)" || exit 1
  has_tty || fail "this needs a Terminal window on this Mac: the passphrase of Yam's signing keychain is asked for there. Over ssh or from a job with no terminal, nothing can ask."
  if [ -f "$KEYCHAIN" ]; then
    open_signing_keychain
    unlock_signing_keychain
    found="$(valid_identities "$KEYCHAIN")"
    if [ -z "$found" ] && certificate_exists; then
      say "\"$YAM_IDENTITY_NAME\" is in the signing keychain, but not trusted for code signing."
      say "Trusting it again keeps the permissions macOS gave the Yam it signed. macOS will ask for your password."
      press_return
      local pem="$YAM_WORK/existing.pem"
      security find-certificate -c "$YAM_IDENTITY_NAME" -p "$KEYCHAIN" >"$pem" </dev/null ||
        fail "could not read \"$YAM_IDENTITY_NAME\" from the signing keychain."
      trust_certificate "$pem"
      found="$(valid_identities "$KEYCHAIN")"
    fi
    [ -n "$found" ] || fail "$KEYCHAIN holds no \"$YAM_IDENTITY_NAME\" that can sign code. Move it to the Trash and run this again: Yam is then signed with a new key, and macOS will ask for Yam's permissions once more."
    OLD_IDENTITY="$(valid_identities "$LOGIN_KEYCHAIN")"
  else
    OLD_IDENTITY="$(valid_identities "$LOGIN_KEYCHAIN")"
    if [ -n "$OLD_IDENTITY" ]; then
      say "Until now Yam's signing key was in your login keychain, where any program you run could sign"
      say "as Yam with it, without a question. This install makes a new key in a locked keychain of its"
      say "own and deletes the old one. The old key cannot be moved, so Yam's signature changes once:"
      say "macOS will ask for Yam's permissions once more (Accessibility and Screen Recording)."
      say ""
    else
      say "There is none yet: making it."
    fi
    press_return
    make_signing_keychain
    open_signing_keychain
    make_identity
    IDENTITY_IS_NEW=1
    found="$(valid_identities "$KEYCHAIN")"
    [ -n "$found" ] || fail "\"$YAM_IDENTITY_NAME\" still cannot sign code. Move $KEYCHAIN to the Trash and run this again."
  fi
  count="$(printf '%s\n' "$found" | wc -l | tr -d ' ')"
  if [ "$count" != "1" ]; then
    fail "there are $count identities called \"$YAM_IDENTITY_NAME\" in $KEYCHAIN ($(printf '%s' "$found" | tr '\n' ' ')). Move it to the Trash and run this again: Yam is then signed with a new key, and macOS will ask for Yam's permissions once more."
  fi
  IDENTITY="$found"
  say "Signing with \"$YAM_IDENTITY_NAME\" ($IDENTITY)."
}

# After the new app is installed: the key the login keychain held before 0.2.16
# is deleted, and when this run made a new identity, what macOS recorded for Yam
# under the old signature is reset, so that nothing signed with an old key keeps
# Yam's permissions and Yam asks for them afresh.
retire_old_identity() {
  local old
  if [ -n "${OLD_IDENTITY:-}" ]; then
    step "Removing the old signing key from your login keychain"
    for old in $OLD_IDENTITY; do
      security delete-identity -Z "$old" "$LOGIN_KEYCHAIN" >/dev/null 2>&1 </dev/null ||
        say "It could not be removed. Delete \"$YAM_IDENTITY_NAME\" from the login keychain yourself, in Keychain Access."
    done
  fi
  if [ "${IDENTITY_IS_NEW:-}" = 1 ]; then
    tccutil reset All "$YAM_BUNDLE_ID" >/dev/null 2>&1 </dev/null || true
  fi
}

# Every Mach-O file under $1, as `file` names them: "<path>\t<what it is>".
# The text tests are skipped, which makes it six times faster over the CLI's
# thirty thousand files; a `file` that does not know one of those tests gets
# the full run instead.
describe_files() {
  local tab
  tab="$(printf '\t')"
  find "$1" -type f -print0 | xargs -0 file -N -F "$tab" -e ascii -e encoding -e tokens -e json -e csv -e cdf \
    -e compress -e tar -e apptype -e elf -- 2>/dev/null ||
    find "$1" -type f -print0 | xargs -0 file -N -F "$tab" --
}

# Every Mach-O file under Contents and every bundle, deepest first, then the app.
# A file built for two architectures is one file to sign: `file` names it once
# and then once more for each architecture, as "<path> (for architecture arm64):",
# and those lines are not paths (the capture helper was the first such file in
# the app, and codesign was sent to a path that did not exist).
signing_order() {
  local app="$1"
  {
    find "$app/Contents" -type d \( -name '*.app' -o -name '*.framework' \)
    describe_files "$app/Contents" | awk -F '\t' '$2 ~ /Mach-O/ && $1 !~ / \(for architecture [^)]*\):$/ { print $1 }'
  } | by_depth
  printf '%s\n' "$app"
}

macos_major() { sw_vers -productVersion | cut -d. -f1; }

# Whether the app in $1 carries the second Node, which programs outside Yam.app
# run (a release from 0.2.15 on). Only such an app has its own Node constrained:
# an earlier one has nothing else for its yam command and Claude Code to run.
has_outside_node() {
  [ -f "$1/Contents/Resources/yam/runtime-node.gz" ] && [ -f "$1/Contents/Resources/yam/runtime-node.sha256" ]
}

# Whether the app's own Node is signed with the launch constraint: the app
# carries the second Node, and this macOS has launch constraints for an app's
# own code (14 and newer; macOS 13's codesign does not know the option).
constrains_node() {
  has_outside_node "$1" && has_constraints
}

has_constraints() { [ "$(macos_major)" -ge 14 ] 2>/dev/null; }

# codesign for one path: the identity, the entitlements file, the path, then
# any further codesign arguments.
sign_one() {
  local identity="$1" entitlements="$2" path="$3"
  shift 3
  codesign --force --sign "$identity" --options runtime --timestamp=none ${KEYCHAIN:+--keychain "$KEYCHAIN"} "$@" \
    --entitlements "$entitlements" "$path" </dev/null
}

sign_app() {
  local app="$1" identity="$2" kind path constrain=0 lock=0
  step "Signing Yam $VERSION (this takes a minute)"
  for kind in app helper plugin capture; do plist_for "$kind" >"$YAM_WORK/entitlements.$kind.plist"; done
  plist_for constraint >"$YAM_WORK/launch-constraint.plist"
  if has_constraints; then lock=1; fi
  if constrains_node "$app"; then
    constrain=1
  elif has_outside_node "$app"; then
    say "macOS $(macos_major) cannot restrict which program starts the Node inside Yam (that needs macOS 14 or newer)."
    say "On this Mac another program you run could start that Node and be answered by macOS as Yam."
  fi
  signing_order "$app" >"$YAM_WORK/signing-order"
  grep -qxF "$app/Contents/MacOS/Yam" "$YAM_WORK/signing-order" ||
    fail "could not find Yam's own program in the app to sign."
  while IFS= read -r path; do
    kind="$(entitlements_kind "${path#"$app"}")"
    if [ "$kind" = node ] && [ "$constrain" = 1 ]; then
      sign_one "$identity" "$YAM_WORK/entitlements.app.plist" "$path" \
        --launch-constraint-responsible "$YAM_WORK/launch-constraint.plist"
    elif [ "$kind" = capture ] && [ "$lock" = 1 ]; then
      sign_one "$identity" "$YAM_WORK/entitlements.capture.plist" "$path" \
        --launch-constraint-responsible "$YAM_WORK/launch-constraint.plist"
    else
      if [ "$kind" = node ]; then kind=app; fi
      sign_one "$identity" "$YAM_WORK/entitlements.$kind.plist" "$path"
    fi 2>"$YAM_WORK/codesign.err" || {
      cat "$YAM_WORK/codesign.err" >&2
      # macOS lets codesign use the key only in the login session that unlocked its keychain: a Terminal window on
      # the Mac. Over ssh, or from a job with no window, it refuses with this and asks nothing (uat-031, BN-2).
      if grep -q errSecInternalComponent "$YAM_WORK/codesign.err"; then
        fail "codesign could not use the key of \"$YAM_IDENTITY_NAME\" (errSecInternalComponent). macOS lets it use the key only from a Terminal window on this Mac, with the signing keychain unlocked there. If you ran this over ssh or from a job with no window, run it in Terminal on the Mac itself."
      fi
      fail "codesign could not sign $path. If macOS asked for a password and it was not given, run this again."
    }
  done <"$YAM_WORK/signing-order"
}

verify_app() {
  local app="$1" identity="$2" requirement hash
  step "Checking the signature"
  codesign --verify --deep --strict "$app" </dev/null 2>"$YAM_WORK/verify.err" || {
    cat "$YAM_WORK/verify.err" >&2
    fail "the signed app does not verify."
  }
  # The requirement pins the certificate by its SHA-1: "certificate leaf" when the certificate is trusted for code
  # signing only (as make_identity trusts it), "certificate root" when it is also trusted as a basic X.509 anchor (as
  # docs/project/signing.md's identity is). Either one is met by every build signed with this certificate.
  requirement="$(codesign -d -r- "$app" 2>&1 </dev/null)"
  hash="$(printf '%s' "$identity" | tr 'A-F' 'a-f')"
  case "$requirement" in
    *"certificate leaf = H\"$hash\""* | *"certificate root = H\"$hash\""*) ;;
    *) fail "the signed app's requirement does not name \"$YAM_IDENTITY_NAME\": $requirement" ;;
  esac
  # The app's own Node starts only for Yam (BN-1): codesign shows "Has Responsible Launch Constraints" for it.
  if constrains_node "$app"; then
    codesign -d --verbose=4 "$app/Contents/Resources/yam/node" 2>&1 </dev/null | grep -q "Responsible Launch Constraints" ||
      fail "the Node inside Yam is not restricted to Yam: its signature carries no launch constraint."
  fi
  # And so does the capture helper, in a release that has one (LV-16).
  if has_constraints && [ -e "$app/Contents/Helpers/yam-capture" ]; then
    codesign -d --verbose=4 "$app/Contents/Helpers/yam-capture" 2>&1 </dev/null | grep -q "Responsible Launch Constraints" ||
      fail "the capture helper inside Yam is not restricted to Yam: its signature carries no launch constraint."
  fi
  say "Valid, and signed by \"$YAM_IDENTITY_NAME\"."
}

clear_quarantine() {
  xattr -dr com.apple.quarantine "$1" 2>/dev/null || true
  if xattr -lr "$1" 2>/dev/null | grep -q 'com.apple.quarantine'; then
    fail "could not remove the download's quarantine mark from Yam."
  fi
}

install_dir() {
  if [ -n "${YAM_INSTALL_DIR:-}" ]; then
    printf '%s\n' "${YAM_INSTALL_DIR%/}"
  elif [ -w /Applications ]; then
    echo /Applications
  else
    echo "$HOME/Applications"
  fi
}

running_from() {
  pgrep -f "$1/Contents/MacOS/Yam( |$)" >/dev/null 2>&1
}

install_app() {
  local app="$1" dir target trash aside="" old_version
  dir="$(install_dir)"
  if [ -z "${YAM_INSTALL_DIR:-}" ] && [ "$dir" != /Applications ]; then
    say "You cannot write to /Applications (you are not an administrator here), so Yam goes in $dir."
  fi
  mkdir -p "$dir" || fail "could not make $dir."
  target="$dir/Yam.app"
  step "Installing in $dir"

  while running_from "$target"; do
    has_tty || fail "Yam is open. Quit it (Yam → Quit Yam) and run this again."
    press_return "Yam is open. Quit it (Yam → Quit Yam), then press Return."
  done

  if [ -e "$target" ]; then
    old_version="$(/usr/libexec/PlistBuddy -c 'Print :CFBundleShortVersionString' "$target/Contents/Info.plist" 2>/dev/null || echo earlier)"
    trash="$HOME/.Trash"
    mkdir -p "$trash"
    aside="$trash/$(aside_name "$trash" "$old_version")"
    mv "$target" "$aside" || fail "could not move the Yam in $dir aside."
  fi
  if ! mv "$app" "$target"; then
    if [ -n "$aside" ]; then mv "$aside" "$target" || true; fi
    fail "could not move Yam into $dir; the Yam that was there is back."
  fi
  codesign --verify --deep --strict "$target" </dev/null 2>/dev/null || fail "Yam in $dir does not verify after the move."
  INSTALLED="$target"
  ASIDE="$aside"
}

# ---------------------------------------------------------------------------
# After the install: what a terminal and an agent start (BN-1)
# ---------------------------------------------------------------------------
#
# The Node inside Yam.app is signed so that macOS starts it only for Yam.app
# (sign_app). The yam command in a terminal and the server Claude Code starts
# run a second Node, which Yam keeps outside the app. The app carries it
# compressed, as nodejs.org built it, so it needs no signing here.

# Where Yam keeps its Node for programs outside the app.
outside_node_path() { printf '%s\n' "$HOME/Library/Application Support/Yam/runtime/node"; }

# Unpacks the second Node that the app in $1 carries, unless the one in place
# is already it, and prints its path. The file is checked against the app's own
# checksum before it is moved into place. Returns 2 when the app carries none
# (a release before 0.2.15), 1 when it could not be put in place.
unpack_outside_node() {
  local yam="$1/Contents/Resources/yam" node dir want have
  has_outside_node "$1" || return 2
  node="$(outside_node_path)"
  dir="$(dirname "$node")"
  want="$(awk 'NR == 1 { print tolower($1) }' "$yam/runtime-node.sha256")"
  mkdir -p "$dir" && chmod 700 "$dir" || return 1
  have=""
  if [ -f "$node" ] && [ ! -L "$node" ]; then
    have="$(shasum -a 256 "$node" </dev/null | awk '{ print tolower($1) }')"
  fi
  if [ "$have" != "$want" ]; then
    rm -f "$dir/.node.unpacking"
    gunzip -c "$yam/runtime-node.gz" >"$dir/.node.unpacking" 2>/dev/null </dev/null || {
      rm -f "$dir/.node.unpacking"
      return 1
    }
    have="$(shasum -a 256 "$dir/.node.unpacking" </dev/null | awk '{ print tolower($1) }')"
    if [ "$have" != "$want" ]; then
      rm -f "$dir/.node.unpacking"
      return 1
    fi
    chmod 700 "$dir/.node.unpacking" && mv -f "$dir/.node.unpacking" "$node" || {
      rm -f "$dir/.node.unpacking"
      return 1
    }
  fi
  chmod 700 "$node" || return 1
  printf '%s\n' "$node"
}

# Moves what an earlier Yam set up onto that Node: `yam setup refresh` rewrites
# the yam command in ~/.local/bin when Yam wrote it, and connects Claude Code
# again when its yam server names this app's own Node. It touches nothing that
# is not Yam's. This runs in a Terminal window, where the second Node runs. A
# failure here does not undo the install: Yam does the same when it is opened.
refresh_setup() {
  local app="$1" node status=0
  node="$(unpack_outside_node "$app")" || status=$?
  if [ "$status" = "2" ]; then return 0; fi
  step "Setting up the yam command and agents for this Yam"
  if [ "$status" != "0" ]; then
    say "Yam's Node for a terminal and for agents could not be put in place."
    say "Open Yam once: it puts it in place and finishes this itself."
    return 0
  fi
  if ! "$node" "$app/Contents/Resources/yam/dist/bin.js" setup refresh </dev/null; then
    say "That did not finish. Open Yam once: it does the same when it starts."
  fi
  return 0
}

usage() {
  say "Install Yam from a GitHub release, signed on this Mac so macOS keeps its permissions across updates."
  say ""
  say "  curl -fsSL $YAM_REPOSITORY_URL/releases/latest/download/install-yam-macos.sh | bash"
  say "  bash install-yam-macos.sh [Yam-darwin-<arch>-<version>.zip]"
  say ""
  say "A zip given here is checked against the SHA256SUMS beside it, or the release's."
  say "YAM_VERSION picks a release other than the latest; YAM_RELEASE_URL a folder with the release's files;"
  say "YAM_INSTALL_DIR a folder other than /Applications."
}

main() {
  set -eu
  case "${1:-}" in
    -h | --help)
      usage
      return 0
      ;;
  esac
  local given="${1:-}" arch
  ZIP="" ZIP_NAME="" VERSION="" APP="" IDENTITY="" KEYCHAIN="" INSTALLED="" ASIDE=""
  LOGIN_KEYCHAIN="" OLD_IDENTITY="" IDENTITY_IS_NEW="" SEARCH_LIST="" SIGNING_KEYCHAIN_OPEN=""

  check_mac
  arch="$(this_arch)"
  YAM_WORK="$(mktemp -d "${TMPDIR:-/tmp}/yam-install.XXXXXX")"
  trap 'close_signing_keychain; rm -rf "$YAM_WORK"' EXIT

  say "Installing Yam on this Mac ($arch)."
  get_checked_zip "$given" "$arch"
  unpack
  ensure_identity
  sign_app "$APP" "$IDENTITY"
  verify_app "$APP" "$IDENTITY"
  close_signing_keychain
  clear_quarantine "$APP"
  install_app "$APP"
  retire_old_identity
  refresh_setup "$INSTALLED"

  step "Done"
  say "Yam $VERSION is in $INSTALLED, signed by \"$YAM_IDENTITY_NAME\" on this Mac."
  say "Its signing keychain is locked again. The next update asks for its passphrase, here in Terminal."
  if [ -n "$ASIDE" ]; then say "The Yam that was there is in the Trash, as $(basename "$ASIDE")."; fi
  if [ "$IDENTITY_IS_NEW" = 1 ]; then
    say "Open Yam from Applications. Its signing key is new, so macOS asks once more: when Yam asks, turn on"
    say "Accessibility and Screen Recording for Yam. Later updates keep them."
    if [ -n "$ASIDE" ]; then
      say "macOS may also ask once to let Yam use \"Yam Safe Storage\" in your keychain: type your login password"
      say "and choose Always Allow."
    fi
  elif [ -n "$ASIDE" ]; then
    say "Open Yam. macOS keeps the Accessibility and Screen Recording permissions you gave it."
    say "macOS may ask once to let Yam use \"Yam Safe Storage\" in your keychain: type your login password"
    say "and choose Always Allow. It asks after each update, because the keychain knows each build apart."
  else
    say "Open Yam from Applications. When it asks, turn on Accessibility and Screen Recording for Yam."
  fi
}

if [ "${YAM_INSTALL_SOURCE_ONLY:-}" != "1" ]; then main "$@"; fi
