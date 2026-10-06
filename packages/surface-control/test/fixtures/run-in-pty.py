"""Run a command in a pseudo-terminal of its own, as a terminal window runs a
shell, copy what it writes to standard output and what is typed to this helper into
it, and exit when it exits.

    python3 -I run-in-pty.py <program> [arguments...]

The live identity tests use this to stand in for a person's terminal. It
replaces `python3 -c 'import pty; pty.spawn(...)'`, which copies until the
terminal reports end-of-file: Linux reports it when the last writer closes,
macOS does not, so on macOS `pty.spawn` never returned and each case waited
for its kill timer (about 30 s, leaving the child behind; the wave 1a
assessment's W1A-09). This waits for the child itself, and does not wait for
anything the child left running in the background.
"""
import os
import pty
import select
import sys

pid, fd = pty.fork()
if pid == 0:
    try:
        os.execvp(sys.argv[1], sys.argv[1:])
    finally:
        os._exit(127)

status = None
# What is typed into this helper is typed into the terminal, until its input ends.
watching = [fd, 0]
while True:
    try:
        ready, _, _ = select.select(watching, [], [], 0.05)
    except InterruptedError:
        continue
    if 0 in ready:
        typed = os.read(0, 1024)
        if typed:
            os.write(fd, typed)
        else:
            watching.remove(0)
        ready = [one for one in ready if one != 0]
        if not ready:
            continue
    if ready:
        try:
            data = os.read(fd, 65536)
        except OSError:
            # Linux: EIO once nothing holds the terminal open.
            data = b""
        if data:
            os.write(1, data)
            continue
        break
    done, waited = os.waitpid(pid, os.WNOHANG)
    if done:
        status = waited
        break

if status is None:
    _, status = os.waitpid(pid, 0)
os.close(fd)
sys.exit(os.waitstatus_to_exitcode(status) & 0xFF)
