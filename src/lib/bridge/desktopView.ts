import { randomBytes } from "node:crypto";
import { request as httpRequest, type IncomingMessage, type ServerResponse } from "node:http";
import { connect, type Socket } from "node:net";
import { GATE_HEADER } from "./desktops";
import { originAllowed } from "./protocol";

// The live view: noVNC served by the container's websockify, proxied through the bridge so the page needs no other port.
// Access is by a 128-bit ticket in the path: valid 60 s, usable for the static files until the WebSocket upgrade, which
// consumes it. The iframe has no bearer token, so the ticket is the credential here.

export const TICKET_TTL_MS = 60_000;
export const TICKET_RE = /^[0-9a-f]{32}$/;

export class TicketStore {
  private tickets = new Map<string, { id: string; expires: number }>();
  constructor(private now: () => number = Date.now) {}

  issue(id: string): string {
    const t = randomBytes(16).toString("hex");
    const n = this.now();
    for (const [k, v] of this.tickets) if (v.expires < n) this.tickets.delete(k);
    this.tickets.set(t, { id, expires: n + TICKET_TTL_MS });
    return t;
  }
  /** Valid for this desktop and not expired (static files); does not use it up. */
  peek(id: string, ticket: string): boolean {
    const v = this.tickets.get(ticket);
    return !!v && v.id === id && v.expires >= this.now();
  }
  /** The WebSocket upgrade: valid once. */
  consume(id: string, ticket: string): boolean {
    const ok = this.peek(id, ticket);
    this.tickets.delete(ticket);
    return ok;
  }
  dropDesktop(id: string) {
    for (const [k, v] of this.tickets) if (v.id === id) this.tickets.delete(k);
  }
}

export type ViewTarget = { id: string; ticket: string; rest: string; search: string };

type Ctx = { port: number; origins: readonly string[]; webPort: (id: string) => number | undefined; gateToken: (id: string) => string | undefined };

const selfOrigin = (port: number) => `http://127.0.0.1:${port}`;
/** The page's origin, or the bridge's own: the WebSocket is opened by the iframe, whose origin is the bridge. */
const originOk = (origin: string | undefined, c: Ctx) => originAllowed(origin, c.origins) || origin === selfOrigin(c.port);

export const frameAncestors = (origins: readonly string[]) => `frame-ancestors ${origins.length ? origins.join(" ") : "'none'"}`;

/** Plain GET/HEAD for the noVNC files. No bearer: the ticket in the path is checked instead. */
export function serveView(req: IncomingMessage, res: ServerResponse, t: ViewTarget, tickets: TicketStore, c: Ctx) {
  const fail = (status: number, msg: string) => {
    res.writeHead(status, { "Content-Type": "text/plain", "Cache-Control": "no-store" });
    res.end(msg);
  };
  if (req.headers.host !== `127.0.0.1:${c.port}`) return fail(403, "Bad Host header");
  if (req.headers.origin && !originOk(req.headers.origin, c)) return fail(403, "Origin not allowed");
  if (req.method !== "GET" && req.method !== "HEAD") return fail(405, "GET only");
  if (!tickets.peek(t.id, t.ticket)) return fail(403, "The view link expired; open the desktop again");
  const web = c.webPort(t.id);
  if (!web) return fail(404, "No such desktop");
  const up = httpRequest({ host: "127.0.0.1", port: web, method: req.method, path: "/" + t.rest + t.search, headers: { host: `127.0.0.1:${web}`, [GATE_HEADER]: c.gateToken(t.id) ?? "" } }, (r) => {
    // Only what the files need: no Set-Cookie, no upstream framing or security headers.
    const headers: Record<string, string> = { "content-security-policy": frameAncestors(c.origins), "cache-control": "no-store" };
    for (const k of ["content-type", "content-length"]) if (typeof r.headers[k] === "string") headers[k] = r.headers[k];
    res.writeHead(r.statusCode ?? 502, headers);
    r.pipe(res);
  });
  up.on("error", () => (res.headersSent ? res.destroy() : fail(502, "The desktop did not answer")));
  res.once("close", () => up.destroy());
  up.end();
}

/** The WebSocket upgrade: Host, Origin and the ticket are checked, the ticket is used up, then the two sockets are piped. */
export function upgradeView(req: IncomingMessage, socket: Socket, head: Buffer, t: ViewTarget, tickets: TicketStore, c: Ctx) {
  const refuse = (line: string) => {
    socket.end(`HTTP/1.1 ${line}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
  };
  if (req.headers.host !== `127.0.0.1:${c.port}`) return refuse("403 Forbidden");
  // A browser always sends Origin on a WebSocket: none, or a foreign one, is refused.
  if (!originOk(req.headers.origin, c)) return refuse("403 Forbidden");
  if (t.rest !== "websockify") return refuse("404 Not Found");
  if (!tickets.consume(t.id, t.ticket)) return refuse("403 Forbidden");
  const web = c.webPort(t.id);
  if (!web) return refuse("404 Not Found");
  const up = connect(web, "127.0.0.1");
  const close = () => {
    up.destroy();
    socket.destroy();
  };
  up.once("error", close);
  socket.once("error", close);
  up.once("connect", () => {
    const lines = [`GET /websockify${t.search} HTTP/1.1`, `Host: 127.0.0.1:${web}`, `${GATE_HEADER}: ${c.gateToken(t.id) ?? ""}`];
    for (let i = 0; i < req.rawHeaders.length; i += 2) {
      const k = req.rawHeaders[i];
      if (!/^(host|origin|x-orrery-token)$/i.test(k)) lines.push(`${k}: ${req.rawHeaders[i + 1]}`);
    }
    up.write(lines.join("\r\n") + "\r\n\r\n");
    if (head.length) up.write(head);
    socket.pipe(up);
    up.pipe(socket);
  });
  up.once("close", () => socket.destroy());
  socket.once("close", () => up.destroy());
}

const VIEW_PATH = /^\/desktops\/([0-9a-f]{16})\/v\/([0-9a-f]{32})(\/[^?]*)?$/;

/** Splits /desktops/:id/v/<ticket>/<rest> or returns null. */
export function parseViewUrl(rawUrl: string): ViewTarget | null {
  const [path, ...q] = rawUrl.split("?");
  const m = VIEW_PATH.exec(path);
  if (!m) return null;
  const rest = (m[3] ?? "/").replace(/^\//, "") || "vnc.html";
  if (rest.split("/").includes("..")) return null;
  return { id: m[1], ticket: m[2], rest, search: q.length ? "?" + q.join("?") : "" };
}
