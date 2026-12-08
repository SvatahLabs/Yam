# Let an agent use your computer

Yam lets an AI agent, such as Claude Code or any MCP client, see your screen,
move the pointer and type, on a Mac or on Ubuntu under X11 (GNOME on Xorg).
Yam decides every one of those acts, not the agent: you are asked first, one
stop stops every agent, and what happens is written to a log only you can read.
Computer use is in **Beta**.

Start with [How Yam keeps you in charge](../computer-use/in-charge.md), one
screen. Then, in order:

1. [Install the Yam app](../computer-use/install.md): one Terminal command on a
   Mac, a `.deb` on Ubuntu.
2. [Connect your agent](../computer-use/connect.md): **Connect Claude Code** in
   Yam, or the configuration for any other MCP agent.
3. [What you'll be asked, in order](../computer-use/what-you-are-asked.md): the
   OS permissions, the agent's first request, and Yam's prompts.
4. [Watching and stopping](../computer-use/watch-and-stop.md): the mark, the
   menu bar, and the stop keys.
5. [What's refused, and why](../computer-use/refusals.md), and the log.
6. [Troubleshooting](../computer-use/troubleshooting.md).

If you are an agent, read the [Agent guide](../agents/guide.md) instead.

## Install the Yam app

On a Mac (macOS 13 or newer), in Terminal:

```bash
curl -fsSL https://github.com/SvatahLabs/Yam/releases/latest/download/install-yam-macos.sh | bash
```

On Ubuntu, download `SHA256SUMS` and the `.deb` for your machine from the
[release](https://github.com/SvatahLabs/Yam/releases), then:

```bash
sha256sum --check --ignore-missing SHA256SUMS
sudo apt install ./yam_*_$(dpkg --print-architecture).deb
```

[Install the Yam app](../computer-use/install.md) says what the Mac script does
(it signs Yam on your Mac, since Yam has no Apple Developer ID), how to update,
and how to install the `yam` command.
