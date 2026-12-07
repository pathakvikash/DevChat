#!/usr/bin/env python3
"""Egress proxy for the agent desktop (Chromium runs with --proxy-server=127.0.0.1:3128).

It resolves every host itself, refuses anything that is not a public address or not port 80/443, and connects to the
address it checked (so a second DNS answer cannot swap in a private one).

is_public_address mirrors isPublicAddress in src/lib/bridge/egress.ts: keep the two tables identical.
"""
import asyncio
import ipaddress
import socket
import sys
import time
from urllib.parse import urlsplit

PORTS = {80, 443}
IDLE_S = 120  # a tunnel with no bytes in either direction for this long is closed
BLOCKED_HOSTS = {"host.docker.internal", "gateway.docker.internal", "localhost"}
V4_BLOCKED = [ipaddress.ip_network(n) for n in (
    "0.0.0.0/8", "10.0.0.0/8", "100.64.0.0/10", "127.0.0.0/8", "169.254.0.0/16", "172.16.0.0/12",
    "192.0.0.0/24", "192.168.0.0/16", "198.18.0.0/15", "224.0.0.0/4", "240.0.0.0/4")]


def is_public_address(text):
    try:
        ip = ipaddress.ip_address(text.strip("[]").split("%")[0])
    except ValueError:
        return False
    if ip.version == 4:
        return not any(ip in net for net in V4_BLOCKED)
    n = int(ip)
    # ::, ::1, ::a.b.c.d, ::ffff:a.b.c.d and NAT64 64:ff9b::/96 are judged as the IPv4 inside.
    if (n >> 32) in (0, 0xFFFF, 0x0064FF9B << 64):
        return is_public_address(str(ipaddress.IPv4Address(n & 0xFFFFFFFF)))
    first = n >> 112
    if (first & 0xFE00) == 0xFC00 or (first & 0xFFC0) == 0xFE80 or (first & 0xFF00) == 0xFF00:
        return False
    return True


async def open_checked(host, port):
    host = host.strip("[]").lower().rstrip(".")
    if port not in PORTS or host in BLOCKED_HOSTS or host.endswith(".localhost"):
        raise PermissionError("blocked")
    loop = asyncio.get_running_loop()
    infos = await loop.getaddrinfo(host, port, type=socket.SOCK_STREAM)
    addrs = [i[4][0] for i in infos]
    if not addrs or not all(is_public_address(a) for a in addrs):
        raise PermissionError("blocked")
    return await asyncio.open_connection(addrs[0], port)


async def pump(reader, writer, last):
    """Copies until EOF, or until neither direction (they share `last`) moved a byte for IDLE_S."""
    try:
        while True:
            try:
                data = await asyncio.wait_for(reader.read(65536), IDLE_S)
            except asyncio.TimeoutError:
                if time.monotonic() - last[0] >= IDLE_S:
                    break
                continue
            if not data:
                break
            last[0] = time.monotonic()
            writer.write(data)
            await writer.drain()
    except (ConnectionError, asyncio.CancelledError):
        pass
    finally:
        try:
            writer.close()
        except Exception:
            pass


def split_hostport(target, default_port):
    if target.startswith("["):
        host, _, rest = target[1:].partition("]")
        return host, int(rest[1:]) if rest.startswith(":") else default_port
    host, sep, port = target.rpartition(":")
    return (host, int(port)) if sep else (target, default_port)


async def handle(reader, writer):
    try:
        head = await asyncio.wait_for(reader.readuntil(b"\r\n\r\n"), 15)
        line, _, rest = head.decode("latin-1").partition("\r\n")
        method, target, _version = line.split(" ", 2)
        if method == "CONNECT":
            host, port = split_hostport(target, 443)
            up_r, up_w = await open_checked(host, port)
            writer.write(b"HTTP/1.1 200 Connection Established\r\n\r\n")
            await writer.drain()
        else:
            u = urlsplit(target)
            if u.scheme != "http" or not u.hostname:
                raise PermissionError("blocked")
            up_r, up_w = await open_checked(u.hostname, u.port or 80)
            path = (u.path or "/") + ("?" + u.query if u.query else "")
            headers = [h for h in rest.split("\r\n") if h and not h.lower().startswith(("proxy-", "connection:"))]
            up_w.write((f"{method} {path} HTTP/1.1\r\n" + "\r\n".join(headers) + "\r\nConnection: close\r\n\r\n").encode("latin-1"))
        last = [time.monotonic()]
        await asyncio.gather(pump(reader, up_w, last), pump(up_r, writer, last))
    except PermissionError:
        writer.write(b"HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\n\r\n")
    except Exception:
        writer.write(b"HTTP/1.1 502 Bad Gateway\r\nContent-Length: 0\r\n\r\n")
    finally:
        try:
            await writer.drain()
            writer.close()
        except Exception:
            pass


async def main():
    server = await asyncio.start_server(handle, "127.0.0.1", 3128)
    async with server:
        await server.serve_forever()


if __name__ == "__main__":
    if len(sys.argv) > 1 and sys.argv[1] == "check":  # for the unit tests: one 1/0 per address read from stdin
        for a in sys.stdin.read().split():
            print(1 if is_public_address(a) else 0)
    else:
        asyncio.run(main())
