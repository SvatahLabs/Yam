# Versioning

Yam is a monorepo of packages that release together. Every package carries the
same version, `CHANGELOG.md` is the whole workspace's changelog, and the
release set is computed by `scripts/lib/release-packages.mjs` rather than
listed by hand.

- **Semantic versioning** for the packages. Until `1.0.0`, a minor version may
  change an interface; the changelog says which.
- **`schemaVersion`** is the contract's own version, carried in every artifact
  and in every schema's `$id` under `https://yam.svatah.com/schema/<version>/`.
  It changes only when an artifact's shape changes in a way a foreign runtime
  must know about, and the conformance fixture changes with it.
- **The tag** `v<version>` is created at the published commit and nowhere else.
  A tag is a claim that a version exists on a registry.
- **What a release contains**: the tarballs, the app installers for three
  operating systems (macOS for both Apple silicon and Intel), and every report
  under `reports/`, generated on the release's commit. The installers are signed
  and notarized when the repository has the signing secrets and unsigned when it
  does not, and the release job says which; see
  [Signing the app installers](signing.md).

The publish itself is one guarded script, `scripts/publish.mjs`: a dry run
unless `--publish`, a manual dispatch of the release workflow, and a publish
identity (the workflow's trusted-publishing token, or `NPM_TOKEN` as a fallback)
all hold. The first release needs `NPM_TOKEN`: npm lets a package trust a
workflow only once the package exists, and uses the token for any package that
does not trust it yet. A publish that stops partway can be run again, because it
skips every version already on the registry.

When npm refuses a package, its answer is a bare `E404` whatever the cause. The
script then prints what npm's own debug log says about the identity it used: the
lines of npm's trusted-publishing code and the requests the registry refused,
and nothing else from that log.

A publish is accepted before it can be installed: the registry listed the last
package of 0.2.15 about six minutes after it was published. So the release job
waits (`scripts/registry-wait.mjs`, 20 minutes at most) until every package is
listed at the new version, and only then checks the registry:
`pnpm quick-start:registry` installs the module (a) packages by name into an
empty project, and `scripts/registry-mcp-smoke.mjs` starts the MCP server with
`npx` from an empty directory.
