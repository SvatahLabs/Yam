# Install the Yam app

Computer use needs the Yam app, from a
[GitHub release](https://github.com/SvatahLabs/Yam/releases). It runs on a Mac,
and on Ubuntu under X11 (GNOME on Xorg). **Windows** is not shipped yet: its
driver is built, but it has not been run on a real Windows computer. **Wayland**
is not either, and Yam does not yet tell a Wayland session apart from X11: pick
*GNOME on Xorg* at the login screen. The
[support matrix](../reference/generated/support-matrix.md) says what has been run.

## On a Mac

macOS 13 or newer, Apple silicon or Intel. Run this in Terminal:

```bash
curl -fsSL https://github.com/SvatahLabs/Yam/releases/latest/download/install-yam-macos.sh | bash
```

Yam has no Apple Developer ID, so the script signs Yam on your Mac instead:

1. It downloads the app for your Mac and checks it against the release's
   `SHA256SUMS`. A download that does not match stops it, and nothing changes.
2. The first time, it makes **Yam Local Signing**, a code-signing certificate
   kept in your login keychain. Its private key cannot be exported, and it is
   trusted for code signing by you only. **macOS asks for your password** to
   trust it, and may ask once more when the key is first used: choose
   **Always Allow**.
3. It signs Yam with that certificate, checks the signature, removes the
   download's quarantine mark from Yam (and nothing else), and moves Yam to
   /Applications. A Yam already there goes to the Trash as `Yam <version>.app`.

To update, run the same command again. It signs the new Yam with the same
certificate, so macOS keeps the Accessibility and Screen Recording permissions
you gave Yam. It ends by running `yam setup refresh`, which moves your `yam`
command and Claude Code's entry onto the Node.js Yam keeps outside the app (see
[the `yam` command](#the-yam-command-on-a-mac)). When the updated Yam first opens, macOS asks once to let it use
"Yam Safe Storage" in your keychain: type your login password and choose
Always Allow. If you delete Yam Local Signing from your keychain, the next
install makes a new one, and macOS asks for both permissions again.

You can download the script and the zip first, with your browser, and run
`bash ~/Downloads/install-yam-macos.sh ~/Downloads/Yam-darwin-arm64-<version>.zip`
(`x64` on an Intel Mac). It checks the zip against the `SHA256SUMS` beside it,
or the release's. If your browser unpacked the zip for you, run the script
without a zip and it downloads one itself.

The checksum catches a broken or swapped download. It does not prove who made
the release, since `SHA256SUMS` comes from the same place as the zip. The app
signed this way opens on the Mac that signed it, and nowhere else.

## On Ubuntu

Download `SHA256SUMS` and the `.deb` for your machine from the release into one
folder: `yam_<version>_amd64.deb` on an Intel or AMD computer,
`yam_<version>_arm64.deb` on an ARM one (Ubuntu on Apple silicon, or an ARM
server). Then check and install; `dpkg --print-architecture` picks the right
one:

```bash
sha256sum --check --ignore-missing SHA256SUMS
sudo apt install ./yam_*_$(dpkg --print-architecture).deb
```

The `.deb` installs `yam` as the command line. Run alone on the desktop, `yam`
opens the app, and the Yam icon opens it too. Run alone over `ssh`, it shows the
command line's help.

## The `yam` command on a Mac

The commands in these pages, such as `yam access watch` and `yam stop`, come
with Yam. To run them in a terminal, press **Install the yam command** in
Access → Set up, beside Connect Claude Code.

- It writes `~/.local/bin/yam`, a short script that runs the command line
  inside this Yam. That folder needs no administrator password.
- The script runs it with a Node.js Yam keeps outside the app,
  `~/Library/Application Support/Yam/runtime/node`. From 0.2.15 macOS starts
  the Node.js inside Yam.app only for Yam.app itself, and stops anything else
  that starts it: a shell prints `Killed: 9`. A `yam` command or an agent's
  entry from before 0.2.15 names that file. Updating with the install script
  mends both, and so do opening the updated Yam once and `yam setup refresh`.
  If the Node.js outside the app is ever missing, `yam` says to open Yam once,
  which puts it back.
- When a new terminal would not look in `~/.local/bin`, it adds one line to
  your shell's login file (`~/.zprofile` for zsh, the Mac's default), and says
  so: `export PATH="$HOME/.local/bin:$PATH"`. Open a new terminal window
  afterwards.
- It never replaces a `yam` it did not write. When another `yam` comes first on
  your PATH, such as one from `npm i -g @svatah/yam`, it says where that one
  is. `npm uninstall -g @svatah/yam` removes the npm one.
- After you move Yam.app, press it again.

Next: [Connect your agent](connect.md).
