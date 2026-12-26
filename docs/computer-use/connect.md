# Connect your agent

An agent uses your computer through Yam MCP's **computer profile**: the screen,
the pointer and the keys, one application at a time, each asked of you first.

## Claude Code: one click

Open **Access** in Yam and choose **Connect Claude Code** under **Set up**. Yam
registers its own server for every project. Claude Code needs no `node` of its
own, and the entry keeps working when you upgrade yours. On a Mac, what it
registers is a short script of Yam's at a path that does not change, in your
own home folder:

```bash
claude mcp remove --scope user yam 2>/dev/null; claude mcp add-json --scope user yam '{"type":"stdio","command":"/Users/you/Library/Application Support/Yam/bin/yam-mcp","args":["--profile","computer"]}'
```

The script starts the server inside Yam.app with the Node.js Yam keeps for
programs outside the app, `~/Library/Application Support/Yam/runtime/node`.
When that Node.js is missing, the script says to open Yam once, which puts it
back. On Ubuntu the entry names the Node.js and the server inside Yam, by their
paths.

When Yam cannot find the `claude` command, it shows that line for you to copy
into your own terminal instead. From a terminal, without the app's window,
`yam setup claude-code` does the same. Connecting again replaces Yam's earlier
entry, so choose it again after you move Yam.app.

**If you connected before 0.2.15**, the entry names the Node.js inside Yam.app,
`/Applications/Yam.app/Contents/Resources/yam/node`. From 0.2.15 macOS starts
that file only for Yam.app itself, so anything else that starts it is stopped
at once: a shell prints `Killed: 9`, and Claude Code shows the `yam` server as
failed. Updating with the install script, or opening the updated Yam once,
moves the entry to the script above. `yam setup refresh` does the same from a
terminal, and so does choosing **Connect Claude Code** again.

Set up also:

- says whether computer control runs inside Yam, and what to do when it does
  not;
- lists each macOS permission still missing and what it is for, with **Open the
  setting** for its pane;
- on a Mac, ends with **Try it**, which brings macOS's two first-use questions
  now, one at a time: choose **Allow** for each.

It says **Set up is done** when nothing is in the way, and on a Mac once Try it
has worked. It checks again when you come back to Yam, and if macOS quits and
reopens Yam while you grant a permission, Yam opens on Set up again.

## Any other MCP agent

In the app, open **Session**, then **Connect an agent** in the inspector.

1. Turn on **It may ask to use this computer** ("Screen, pointer and keys, one
   application at a time, each asked of you first.").
2. Choose **Pair an agent** to give it a name of its own. A paired agent keeps
   what you allow across restarts, and only a paired agent can be allowed
   always. Unpaired, "an agent is known by the name its client gives, which
   any client can give."
3. Choose **Copy configuration** and put it in your agent's settings.

Before pairing, the configuration from Yam.app on a Mac looks like this:

```json
{
  "mcpServers": {
    "yam": {
      "command": "/Users/you/Library/Application Support/Yam/bin/yam-mcp",
      "args": [
        "--profile",
        "computer"
      ]
    }
  }
}
```

It names the same script as Connect Claude Code, which starts the MCP server
inside Yam.app, so the server is the app's own version and your computer needs
no Node.js. On Ubuntu it names the Node.js and the server inside Yam instead.
The paths differ from computer to computer: copy the configuration from the
panel, which fills in the right ones, rather than typing this one. **Test the
connection** starts the same server from inside Yam and checks that Yam
answers. Where Yam has no Node.js of its own beside it, a workspace build, the
command uses the Node.js that runs Yam; where it has no server of its own, the
panel copies `npx -y @svatah/yam-mcp --profile computer` instead.

To pair from a terminal of your own instead: `yam access agents --pair <name>`.

## By hand

Register the server Yam ships in one line:

```bash
claude mcp add yam -- yam mcp --profile computer
```

With Yam.app installed, `yam mcp` runs the server the app carries, the one the
configuration above starts, so the server and Yam are the same version. A `yam`
installed from npm (`npm i -g @svatah/yam`) does not carry the server, and
there `yam mcp` says it is not installed. Install it beside the CLI with
`npm i -g @svatah/yam-mcp`, or register
`npx -y @svatah/yam-mcp --profile computer` instead of
`yam mcp --profile computer`. If the server and Yam ever differ, the
server says so in its first answer: update the one that is behind.

Next: [What you'll be asked, in order](what-you-are-asked.md).
