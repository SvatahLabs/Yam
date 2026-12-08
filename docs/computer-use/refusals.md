# What's refused, and why

Every refusal says who refused and why: your settings ("A person refused
this: …"), a switch on Access, a configuration you have not confirmed yet, you
in the agent's app (with your reason), or nobody to ask ("This needs a
person's permission: drive gedit", and how to answer). The agent is told in the
same words, and told not to ask again when the answer was yours.

- **System Settings and password managers**, unless you allow them by name.
  A grant for every application, a handover and a program on the command line
  do not cover them. (Since 0.2.13 terminals, browsers, code editors and the
  OS shell are covered by a grant for every application and by a handover;
  each one an agent uses is shown in Access.)
- **What you never allow**: cloud metadata addresses, pages that are not web
  pages (`file:`, `javascript:` …) and browsers on other computers, by default,
  and whatever you add under **Never allowed** in Access or with
  `yam access never`. Each default can be switched off there.
- **Yam's own windows**: "That would reach a window no agent may use." And
  the program where you answer: "That would reach the program where a person
  answers Yam's requests."
- **A stale click.** An agent points into a screenshot. If the screen moved on,
  Yam refuses: "A different window is at that point than in the screenshot.
  Take a new screenshot and point into it." Screenshots expire after ten
  minutes.
- **Another program's input.** While another program sends keys or clicks, the
  agent waits until the keyboard and mouse are left alone.
- **Anything after a stop**, until you let agents act again.

## The log

Every request, answer and act is in the log. It records typed text only as its
length unless you opt in.

```bash
yam access log            # what was asked, decided and done
yam access log --verify   # says where the chain breaks, if it does
```

The [CLI reference](../reference/generated/cli.md) has every `yam access`
command.

Next: [Troubleshooting](troubleshooting.md).
