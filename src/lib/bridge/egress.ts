// Which addresses the desktop's egress proxy may connect to. desktop/egress.py mirrors this table and logic; keep them in
// step (src/lib/__tests__/bridgeDesktops.test.ts runs both over the same cases when python3 is on PATH).
// ponytail: 6to4 (2002::/16) and Teredo tunnels are not unwrapped, so they are allowed; the in-container proxy is not the last wall.

const V4_BLOCKED: [string, number][] = [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["224.0.0.0", 4],
  ["240.0.0.0", 4],
];

function parseV4(s: string): number | null {
  const p = s.split(".");
  if (p.length !== 4 || !p.every((x) => /^\d{1,3}$/.test(x) && Number(x) <= 255)) return null;
  return ((Number(p[0]) << 24) | (Number(p[1]) << 16) | (Number(p[2]) << 8) | Number(p[3])) >>> 0;
}

const inNet = (n: number, base: string, bits: number) => n >>> (32 - bits) === parseV4(base)! >>> (32 - bits);

/** Eight 16-bit words, or null. Accepts `::` and a trailing dotted IPv4. */
function parseV6(raw: string): number[] | null {
  let s = raw.split("%")[0];
  const m = /^(.*:)(\d+\.\d+\.\d+\.\d+)$/.exec(s);
  if (m) {
    const v4 = parseV4(m[2]);
    if (v4 === null) return null;
    s = m[1] + ((v4 >>> 16) & 0xffff).toString(16) + ":" + (v4 & 0xffff).toString(16);
  }
  const halves = s.split("::");
  if (halves.length > 2) return null;
  const side = (h: string) => (h === "" ? [] : h.split(":"));
  const head = side(halves[0]);
  const tail = halves.length === 2 ? side(halves[1]) : [];
  const fill = 8 - head.length - tail.length;
  if (halves.length === 2 ? fill < 1 : fill !== 0) return null;
  const words = [...head, ...Array(halves.length === 2 ? fill : 0).fill("0"), ...tail];
  if (!words.every((w) => /^[0-9a-f]{1,4}$/i.test(w))) return null;
  return words.map((w) => parseInt(w, 16));
}

const dotted = (n: number) => `${n >>> 24}.${(n >>> 16) & 255}.${(n >>> 8) & 255}.${n & 255}`;

/** True only for an address a public site can have. Anything that does not parse is refused. */
export function isPublicAddress(ip: string): boolean {
  const addr = ip.replace(/^\[|\]$/g, "");
  const v4 = parseV4(addr);
  if (v4 !== null) return !V4_BLOCKED.some(([b, bits]) => inNet(v4, b, bits));
  const w = parseV6(addr);
  if (!w) return false;
  const embedded = ((w[6] << 16) | w[7]) >>> 0;
  // ::, ::1, ::a.b.c.d and ::ffff:a.b.c.d are judged as the IPv4 inside; so is NAT64 64:ff9b::/96.
  if (w.slice(0, 5).every((x) => x === 0) && (w[5] === 0 || w[5] === 0xffff)) return isPublicAddress(dotted(embedded));
  if (w[0] === 0x64 && w[1] === 0xff9b && w.slice(2, 6).every((x) => x === 0)) return isPublicAddress(dotted(embedded));
  if ((w[0] & 0xfe00) === 0xfc00) return false; // fc00::/7
  if ((w[0] & 0xffc0) === 0xfe80) return false; // fe80::/10
  if ((w[0] & 0xff00) === 0xff00) return false; // multicast
  return true;
}

export const EGRESS_PORTS = [80, 443];
export const EGRESS_BLOCKED_HOSTS = ["host.docker.internal", "gateway.docker.internal", "localhost"];
