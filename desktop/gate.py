#!/usr/bin/env python3
"""Token gate for the desktop's published ports (noVNC on 6080, DevTools on 9223).

Docker lets a container on another network route to this one's published ports, and masquerades the source, so the address
cannot tell the bridge from another container. The bridge sends X-Orrery-Token (a per-desktop secret it chose at `docker
run`) on every connection; anything without it gets a 403 and nothing is forwarded. The header is removed before forwarding.

Usage: gate.py LISTEN_ADDR LISTEN_PORT TARGET_PORT   (the target is on 127.0.0.1; the token is read from /tmp/gatetoken)
"""
import asyncio
import hmac
import sys

MAX_HEAD = 16384


def make_handler(token, target_port):
    async def copy(reader, writer):
        try:
            while True:
                data = await reader.read(65536)
                if not data:
                    break
                writer.write(data)
                await writer.drain()
        except (ConnectionError, asyncio.CancelledError):
            pass
        finally:
            try:
                writer.close()
            except Exception:
                pass

    async def handle(reader, writer):
        up_w = None
        try:
            head = await asyncio.wait_for(reader.readuntil(b"\r\n\r\n"), 10)
            if len(head) > MAX_HEAD:
                raise PermissionError
            given = b""
            lines = head.split(b"\r\n")
            kept = [lines[0]]
            for line in lines[1:]:
                name, _, value = line.partition(b":")
                if name.strip().lower() == b"x-orrery-token":
                    given = value.strip()  # the secret stops here: Chromium and noVNC never see it
                else:
                    kept.append(line)
            head = b"\r\n".join(kept)
            if not hmac.compare_digest(given, token):
                raise PermissionError
            up_r, up_w = await asyncio.open_connection("127.0.0.1", target_port)
            up_w.write(head)
            await asyncio.gather(copy(reader, up_w), copy(up_r, writer))
        except Exception:
            if up_w is None:
                writer.write(b"HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\nConnection: close\r\n\r\n")
        finally:
            try:
                await writer.drain()
                writer.close()
            except Exception:
                pass

    return handle


async def main(addr, port, target_port):
    with open("/tmp/gatetoken", "rb") as f:
        token = f.read().strip()
    server = await asyncio.start_server(make_handler(token, target_port), addr, port, limit=MAX_HEAD)
    async with server:
        await server.serve_forever()


if __name__ == "__main__":
    asyncio.run(main(sys.argv[1], int(sys.argv[2]), int(sys.argv[3])))
