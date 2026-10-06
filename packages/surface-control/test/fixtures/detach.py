"""Run a command in a POSIX session of its own and wait for it: `setsid -w`,
on any POSIX system (macOS has no `setsid` command).

    python3 -I detach.py <program> [arguments...]

A process that leads its process group cannot start a session, so, like
util-linux's `setsid`, it forks first when it has to. PA-02's acceptance runs
the escalation "after setsid"; this is that step where `setsid` is missing.
"""
import os
import sys

if os.getpgrp() == os.getpid():
    child = os.fork()
    if child != 0:
        _, status = os.waitpid(child, 0)
        sys.exit(os.waitstatus_to_exitcode(status) & 0xFF)
os.setsid()
os.execvp(sys.argv[1], sys.argv[1:])
