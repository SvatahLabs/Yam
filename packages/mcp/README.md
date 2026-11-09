# @svatah/yam-mcp

The Yam MCP server: the surface tools an agent drives a browser, an application,
an API or a terminal with, and — where a project is open — the operation tools
that compile, lint, run, record and heal.

```json
{ "mcpServers": { "yam": { "command": "npx", "args": ["-y", "@svatah/yam-mcp"] } } }
```

With no argument it offers the surface tools and opens no project — which is
what an agent driving a browser or an application wants. Name a directory to add
the operation tools and write a trajectory there:

```json
{ "mcpServers": { "yam": { "command": "npx", "args": ["-y", "@svatah/yam-mcp", "/path/to/project"] } } }
```

`--http` serves the same tools over Streamable HTTP on loopback behind a bearer
token, for a client that cannot start a program.

It is its own package because the MCP SDK is six megabytes against six for
everything Yam wrote, so every CLI install would pay a hundred per cent overhead
for a feature most never touch. Yam.app carries it beside the CLI, so there
`yam mcp` runs it, with the same flags; with the npm CLI alone, install this
package beside it (`npm i -g @svatah/yam-mcp`) or run it with npx.

An agent and a person share one broker, so a session either opens is one both can
see, and whoever holds a target is named.
