"""Run a command in a pseudo-terminal of its own, as a terminal window runs a
shell, copy what it writes to standard output, and exit when it exits.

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
while True:
    try:
        ready, _, _ = select.select([fd], [], [], 0.05)
    except InterruptedError:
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
