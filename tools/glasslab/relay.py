#!/usr/bin/env python3
"""glass_mode_add, the native messaging host: passes messages between the browser and the helper's socket beside this file.
It decides nothing (helper.py checks every message) and starts nothing, so it also works inside the browser's Flatpak
sandbox, which needs to see this one folder only. The browser ends it with the connection; jobs carry on without it."""
import json, os, socket, struct, sys, threading
from pathlib import Path

LIMIT = 64 * 1024           # browser → helper; an add request is under 300 bytes
SOCKET = Path(__file__).resolve().parent / "helper.sock"


def read_frame(f):
    head = f.read(4)
    if len(head) < 4:
        return None
    n = struct.unpack("@I", head)[0]
    return f.read(n) if n <= LIMIT else None


def write_frame(f, data):
    f.write(struct.pack("@I", len(data)) + data)
    f.flush()


def main():
    out = sys.stdout.buffer
    s = socket.socket(socket.AF_UNIX)
    try:
        s.connect(str(SOCKET))
    except OSError:
        return write_frame(out, json.dumps({"error": "not-running"}).encode())

    def down():
        for line in s.makefile("rb"):
            write_frame(out, line.strip())
        os._exit(0)
    threading.Thread(target=down, daemon=True).start()
    while (frame := read_frame(sys.stdin.buffer)) is not None:
        try:
            s.sendall(json.dumps(json.loads(frame)).encode() + b"\n")       # one line per message, whatever came in
        except ValueError:
            pass


if __name__ == "__main__":
    main()
