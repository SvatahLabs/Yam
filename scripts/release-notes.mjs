#!/usr/bin/env node
/**
 * The body of a GitHub release (0.2.11, docs/spec/computer-control/release-0.2.11.md § 2).
 *
 *   node scripts/release-notes.mjs [--tag <ref>] [--version <version>] > release-notes.md
 *
 * Prints the CHANGELOG section of the version, without its `## [x.y.z] — date`
 * heading (GitHub titles the page with the tag), then how to install. The
 * version is the root package.json's unless `--version` names one. With
 * `--tag`, refuses unless the tag is `v<version>`. Refuses, exit 1, when the
 * CHANGELOG has no section for the version, so a tag pushed without its notes
 * fails the release job instead of publishing an empty page.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

function arg(name) {
  const at = process.argv.indexOf(name);
  return at === -1 ? undefined : process.argv[at + 1];
}

function refuse(message) {
  process.stderr.write(`release-notes: ${message}\n`);
  process.exit(1);
}

const version = arg("--version") ?? JSON.parse(readFileSync(join(root, "package.json"), "utf8")).version;
const tag = arg("--tag");
if (tag !== undefined && tag !== `v${version}`) {
  refuse(`the tag is ${tag}, and the version is ${version}: tag v${version}, or bump the version first.`);
}

const changelog = readFileSync(join(root, "CHANGELOG.md"), "utf8").split("\n");
const heading = `## [${version}]`;
const start = changelog.findIndex((line) => line.startsWith(heading));
if (start === -1) {
  refuse(`CHANGELOG.md has no "${heading}" section: write the release's notes before tagging it.`);
}
let end = changelog.findIndex((line, index) => index > start && line.startsWith("## ["));
if (end === -1) end = changelog.length;
const section = changelog.slice(start + 1, end).join("\n").trim();
if (section === "") {
  refuse(`CHANGELOG.md's "${heading}" section is empty.`);
}

const install = `## Install

**macOS** (Apple silicon or Intel, macOS 13 or newer), in Terminal:

\`\`\`bash
curl -fsSL https://github.com/SvatahLabs/Yam/releases/latest/download/install-yam-macos.sh | bash
\`\`\`

Yam has no Apple Developer ID, so \`install-yam-macos.sh\` installs the app and signs it on your Mac. It checks the
app against \`SHA256SUMS\`, signs it with "Yam Local Signing", an identity it makes once, and installs it in
/Applications. The identity's key is kept in a keychain of its own that stays locked: you choose its passphrase the
first time, in Terminal, and the script asks for it at each update. Signing on your own Mac is what lets macOS keep
Yam's permissions across updates. Run the same command again to update; when Yam first opens after an update, macOS
asks once to let it use "Yam Safe Storage" in your keychain: type your login password and choose Always Allow.

**Ubuntu** (GNOME on Xorg): download \`SHA256SUMS\` and the \`.deb\` for your machine, \`yam_${version}_amd64.deb\` on
an Intel or AMD computer or \`yam_${version}_arm64.deb\` on an ARM one, into one folder, then:

\`\`\`bash
sha256sum --check --ignore-missing SHA256SUMS
sudo apt install ./yam_*_$(dpkg --print-architecture).deb
\`\`\`

**Windows** comes later: it has not been run on a real Windows computer yet.

More: [Install the Yam app](https://github.com/SvatahLabs/Yam/blob/v${version}/docs/computer-use/install.md).
`;

process.stdout.write(`${section}\n\n${install}`);
