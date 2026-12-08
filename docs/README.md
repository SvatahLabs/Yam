# Yam documentation

Yam lets an AI agent use your computer while you stay in charge: it sees the
screen, moves the pointer and types, and Yam decides every act, asks you first,
and stops every agent at one key. Yam is also an automation runtime: an agent
drives a browser, a desktop app, an API or a terminal through one set of tools,
and what it did can be replayed later with no model in the loop. Yam is from
[Svatah Labs](https://github.com/SvatahLabs) and is in **Beta**. The
[support matrix](reference/generated/support-matrix.md) says which platforms
have been driven and how far; it is generated from measured runs rather than
written.

| If you are | Start with |
|---|---|
| a person who wants an agent to use your computer | [How Yam keeps you in charge](computer-use/in-charge.md) |
| an agent about to use Yam's tools | [Agent guide](agents/guide.md) |
| wiring Yam MCP into an agent | [Yam MCP](concepts/yam-mcp.md) and [MCP](mcp.md) |
| testing or automating an application | [Setup](setup.md), then [Your first flow](getting-started/first-flow.md) |
| working on Yam itself | [Developer guide](developer-guide.md) |

## For people: let an agent use your computer

1. [How Yam keeps you in charge](computer-use/in-charge.md), the promise on one screen.
2. [Install the Yam app](computer-use/install.md), one Terminal command on a Mac, a `.deb` on Ubuntu.
3. [Connect your agent](computer-use/connect.md), Connect Claude Code, or the configuration for any MCP agent.
4. [What you'll be asked, in order](computer-use/what-you-are-asked.md), the OS permissions, the agent's request, Yam's prompts.
5. [Watching and stopping](computer-use/watch-and-stop.md), the mark, the menu bar, and the stop keys.
6. [What's refused, and why](computer-use/refusals.md), and the log only you read.
7. [Troubleshooting](computer-use/troubleshooting.md).

The same steps on one page: [Let an agent use your computer](getting-started/computer-control.md).

## For agents

- [Agent guide](agents/guide.md), what to do before and while you use Yam: the profiles, asking for access, every refusal and what to do next, the stop, and what never to do.
- [MCP tools by profile](reference/generated/mcp-tools.md), every tool's description and inputs, generated from the server.
- [`llms.txt`](../llms.txt), an index of these pages, and [`llms-full.txt`](../llms-full.txt), the guide, the tools and the computer-use pages in one file.
- [MCP](mcp.md), the server's options and tools, for the person wiring it up, and [Yam MCP](concepts/yam-mcp.md), how an agent's session becomes a test.

## Drive and replay any surface

1. [Setup](setup.md), from `npm install` to a working machine, including the permissions macOS wants and which program it grants them to.
2. [Install Yam and control something](getting-started/install-and-first-control.md), a browser and a native application driven by hand, then by an agent through Yam MCP.
3. [Features](features.md), what Yam does, one feature at a time, with pictures, and [Examples](examples.md), working code for the things people do most.
4. [Your first flow](getting-started/first-flow.md), from `yam init` to a replayed plan.
5. [One plan, three ways to run it](getting-started/one-plan-three-ways.md), as a test, a workflow and an agent tool.
6. [Bindings in a plain Playwright project](getting-started/playwright-quick-start.md), the smaller thing to adopt if you already have a Playwright suite.
7. [API reference](api.md), the four ways in and which to pick.

## Guides

- [Record bindings](guides/record-bindings.md)
- [Heal bindings when the interface changes](guides/heal-bindings.md)
- [Write a flow](guides/write-a-flow.md)
- [Run in CI](guides/run-in-ci.md)
- [Run a story from cron](guides/run-from-cron.md)
- [Expose a story as an MCP tool](guides/expose-a-tool-over-mcp.md)
- [Add an adapter and pass conformance](guides/add-an-adapter.md)
- [Write a foreign runtime](guides/write-a-foreign-runtime.md)
- [Use the desktop app](guides/use-the-app.md)

## Concepts

- [Yam MCP](concepts/yam-mcp.md), how an agent drives Yam, and how its session becomes a test
- [The three layers](concepts/three-layers.md)
- [The agent surface](concepts/agent-surface.md)
- [Determinism and provenance](concepts/determinism-and-provenance.md)
- [Bindings and fingerprints](concepts/bindings-and-fingerprints.md)
- [The compiler tiers](concepts/compiler-tiers.md)
- [Behaviors](behaviors.md)
- [Privacy mode](privacy.md)

## Reference

Written by hand:

- [API reference](api.md), the four ways in and which to pick
- [The flow language](flow-language.md), every sentence pattern and IR action
- [The agent surface contract](agent-surface.md), what an adapter implements
- [MCP](mcp.md), the operation tools and the raw surface
- [The REPL](repl.md)
- [The local model, Tier 2](local-model.md) and [the fine-tune](finetune.md)

Generated from the code by `pnpm docs:build`, and checked in CI so they cannot drift:

- [MCP tools by profile](reference/generated/mcp-tools.md), what the server offers an agent
- [Support matrix](reference/generated/support-matrix.md), which adapters have been driven and how far
- [The `yam` command line](reference/generated/cli.md)
- [Packages and their exports](reference/generated/packages/README.md)
- [JSON Schemas](reference/generated/schemas/README.md)
- [The local service HTTP API](reference/generated/http-api.md)
- [Glossary](reference/glossary.md): the words on screen and the words in the code

## Project

- [Surface-first mission proposal](spec/surface-first/README.md), with Yam-on-Yam gap analysis, requirements, design and implementation tasks
- [Changelog](../CHANGELOG.md) · [Versioning](project/versioning.md)
- [Reports](project/reports.md), the published numbers and how to regenerate them
- [Signing the app installers](project/signing.md), the certificates and secrets a signed release needs, and how to check one
- [Continuous integration](ci.md)
- [Contributing](../CONTRIBUTING.md) · [Developer guide](developer-guide.md) · [Security](project/security.md)
- [The specification](spec/), the source of truth: [requirements](spec/requirements.md), [HLD](spec/hld.md), [LLD](spec/lld.md), [tasks](spec/tasks.md), and every phase's [record and verification](spec/progress/)
