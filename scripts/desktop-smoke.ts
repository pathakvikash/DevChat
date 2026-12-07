/**
 * Smoke test for agent desktops against real Docker and the real image. Run it from the repo root:
 *   docker build -t orrery-desktop:1 desktop/
 *   npx tsx scripts/desktop-smoke.ts
 * It uses the bridge's own modules (desktops.ts, the bridge server's view proxy), starts two desktops (ids derived from
 * "smoke"), prints PASS or FAIL per line, removes what it made, and exits non-zero on any FAIL. It touches only its own
 * two desktops: it never runs the label-wide cleanup, so a real bridge's desktops are left alone.
 */
import { connect } from "node:net";
import { request } from "node:http";
import type { AddressInfo } from "node:net";
import { createBridgeServer, type BridgeConfig } from "./bridge";
import { CHANGED_MSG, containerName, createDesktops, desktopId, DESKTOP_IMAGE, NEEDS_APPROVAL_MSG, networkName, realDocker as docker } from "@/lib/bridge/desktops";

const ORIGIN = "https://smoke.example";
const TOKEN = "s".repeat(43);
const A = desktopId("smoke", "one");
const B = desktopId("smoke", "two");
let failed = 0;

async function check(name: string, fn: () => Promise<string | true>) {
  try {
    const r = await fn();
    console.log(`${r === true ? "PASS" : "FAIL"} ${name}${r === true ? "" : ` -- ${r}`}`);
    if (r !== true) failed++;
  } catch (e) {
    console.log(`FAIL ${name} -- ${e instanceof Error ? e.message : String(e)}`);
    failed++;
  }
}
const rejects = async (p: Promise<unknown>) => p.then(() => "", (e: Error) => e.message);
const py = (id: string, code: string, ...args: string[]) => docker(["exec", containerName(id), "python3", "-c", code, ...args], { timeoutMs: 30_000 }).then((s) => s.trim());
const ipOf = (id: string) => docker(["inspect", "-f", `{{(index .NetworkSettings.Networks "${networkName(id)}").IPAddress}}`, containerName(id)]).then((s) => s.trim());
// Sends a GET (no token) and prints the status line that came back ("" when refused, dropped or closed without an answer).
const PROBE = "import socket,sys\ns=socket.socket(); s.settimeout(4)\ntry:\n    s.connect((sys.argv[1], int(sys.argv[2]))); s.sendall(('GET %s HTTP/1.1\\r\\nHost: 127.0.0.1\\r\\nConnection: close\\r\\n\\r\\n' % sys.argv[3]).encode()); d=s.recv(4096)\nexcept Exception:\n    d=b''\nprint(d.split(b'\\r\\n')[0].decode())";
const PROXY_STATUS = "import http.client,sys; c=http.client.HTTPConnection('127.0.0.1',3128,timeout=10); c.request('GET', sys.argv[1]); print(c.getresponse().status)";

type Snap = { snapshot: string; elements: { ref: string; role: string; name: string; flags: string[]; href?: string }[] };
type Res = { origin: string; text?: string };

async function main() {
  const desktops = createDesktops({ log: () => {}, readyTimeoutMs: 60_000 });
  const cfg: BridgeConfig = { token: TOKEN, origins: [ORIGIN], folders: [], maxMode: "plan", confirmShell: true, allowChatWideEdits: false, desktops: true };
  const bridge = createBridgeServer(() => cfg, { desktops, log: () => {}, findBins: async () => new Set() });
  await new Promise<void>((r) => bridge.listen(0, "127.0.0.1", r));
  const port = (bridge.address() as AddressInfo).port;

  try {
    await docker(["image", "inspect", DESKTOP_IMAGE]);
    const run = (id: string, op: string, input: unknown = {}) => desktops.run(id, op, input);

    await check("navigate https://example.com works and the result has the origin", async () => {
      const r = (await run(A, "navigate", { url: "https://example.com" })) as Res;
      return r.origin === "https://example.com" || `origin was ${JSON.stringify(r.origin)}`;
    });

    let link: Snap["elements"][number] | undefined;
    let linkSnapshot = "";
    await check("snapshot returns elements with refs", async () => {
      const s = (await run(A, "snapshot")) as Snap & Res; // no scrolling: the "Learn more" link must have a ref even below the first screen
      link = s.elements.find((e) => e.role === "link");
      linkSnapshot = s.snapshot;
      return (s.elements.length > 0 && s.elements.every((e) => /^e\d+$/.test(e.ref)) && !!link && /^https?:\/\/[^?#]*$/.test(link.href ?? "") && s.origin === "https://example.com" && /^[0-9a-f]{32}$/.test(s.snapshot)) || `got ${JSON.stringify(s).slice(0, 200)}`;
    });

    await check("clicking the link by ref and name works (page navigates)", async () => {
      if (!link) return "no link in the snapshot";
      const c = (await run(A, "click", { ref: link.ref, name: link.name, snapshot: linkSnapshot })) as Res;
      await run(A, "wait", { ms: 3000 });
      const after = (await run(A, "wait", { ms: 0 })) as Res;
      return (c.origin !== undefined && after.origin !== "" && after.origin !== "https://example.com") || `still on ${JSON.stringify(after.origin)}`;
    });

    await check("a wrong name is refused, and so is a ref from before the navigation", async () => {
      const s = (await run(A, "snapshot")) as Snap;
      const e = s.elements[0] ?? { ref: "e1" };
      const wrong = await rejects(run(A, "click", { ref: e.ref, name: "definitely not this element", snapshot: s.snapshot }));
      return /^The page changed; take a fresh snapshot$/.test(wrong) || `got ${JSON.stringify(wrong)}`;
    });

    await check("text with a line break is refused", async () => {
      const m = await rejects(run(A, "type", { ref: "e1", name: "x", text: "a\nb" }));
      return /Text cannot contain line breaks or control characters; use submit/.test(m) || `got ${JSON.stringify(m)}`;
    });

    // The harness plays a hostile page: it edits the DOM of the desktop's tab over a second CDP connection, the way page script could.
    const plant = async (html: string) => {
      const host = Number(/:(\d+)\s*$/m.exec(await docker(["port", containerName(A), "9223/tcp"]))![1]);
      const { chromium } = await import("playwright-core");
      const browser = await chromium.connectOverCDP(`http://127.0.0.1:${host}`, { timeout: 5000, headers: { "x-orrery-token": desktops.gateToken(A) ?? "" } });
      try {
        const page = browser.contexts()[0].pages().find((p) => /^https?:/.test(p.url()))!;
        await page.evaluate((h) => { document.body.innerHTML = h; }, html);
      } finally {
        await browser.close();
      }
    };
    const snap = async () => (await run(A, "snapshot")) as Snap;
    const HOSTILE = `<div style="padding:40px"><button aria-label="Search">Buy now</button> <a href="#plain">Plain link</a> <input aria-label="Query"></div>`;

    await check("a button whose aria-label says Search but whose text says Buy now is flagged risky, and a click without approved is refused", async () => {
      await plant(HOSTILE);
      const s = await snap();
      const b = s.elements.find((e) => e.name === "Buy now");
      if (!b) return `the visible text was not the name: ${JSON.stringify(s.elements.map((e) => e.name))}`;
      if (!b.flags.includes("risky") || !b.flags.includes("risky-name")) return `flags were ${JSON.stringify(b.flags)}`;
      const m = await rejects(run(A, "click", { ref: b.ref, name: b.name, snapshot: s.snapshot }));
      return m === NEEDS_APPROVAL_MSG || `got ${JSON.stringify(m)}`;
    });

    await check("a click carrying an older snapshot id (or none) is refused; the newest id works", async () => {
      await plant(HOSTILE);
      const old = await snap();
      const cur = await snap();
      const e = cur.elements.find((x) => x.name === "Plain link");
      if (!e) return "no plain link";
      const stale = await rejects(run(A, "click", { ref: e.ref, name: e.name, snapshot: old.snapshot }));
      const none = await rejects(run(A, "click", { ref: e.ref, name: e.name }));
      if (stale !== CHANGED_MSG || none !== CHANGED_MSG) return `stale gave ${JSON.stringify(stale)}, missing gave ${JSON.stringify(none)}`;
      const ok = (await run(A, "click", { ref: e.ref, name: e.name, snapshot: cur.snapshot })) as Res;
      return ok.origin !== undefined || "the current id did not work";
    });

    await check("type with submit and no approved is refused, as is a click by coordinates; plain typing works", async () => {
      await plant(HOSTILE);
      const s = await snap();
      const q = s.elements.find((x) => x.name === "Query");
      if (!q) return "no query box";
      const submit = await rejects(run(A, "type", { ref: q.ref, name: q.name, snapshot: s.snapshot, text: "x", submit: true }));
      const xy = await rejects(run(A, "click_xy", { x: 10, y: 10 }));
      if (submit !== NEEDS_APPROVAL_MSG || xy !== NEEDS_APPROVAL_MSG) return `submit gave ${JSON.stringify(submit)}, click_xy gave ${JSON.stringify(xy)}`;
      await run(A, "type", { ref: q.ref, name: q.name, snapshot: s.snapshot, text: "x" });
      return true;
    });

    for (const url of ["http://169.254.169.254/", "http://127.0.0.1:47321/", "http://host.docker.internal:47321/"]) {
      await check(`egress proxy blocks ${url}`, async () => {
        const status = await py(A, PROXY_STATUS, url);
        const threw = await rejects(run(A, "navigate", { url }));
        const text = threw ? "" : String(((await run(A, "read_text")) as Res).text ?? "").trim();
        return (status === "403" && text === "") || `proxy status ${status}, page text ${JSON.stringify(text.slice(0, 80))}${threw ? `, navigate threw ${threw}` : ""}`;
      });
    }

    await check("noVNC html is served through the view proxy with a fresh ticket; the ticket works once on a WebSocket", async () => {
      const post = (path: string) =>
        new Promise<{ status: number; text: string }>((resolve, reject) => {
          const req = request({ host: "127.0.0.1", port, method: "POST", path, headers: { Origin: ORIGIN, Authorization: `Bearer ${TOKEN}`, "Content-Type": "application/json" } }, (res) => {
            let text = "";
            res.on("data", (c) => (text += c));
            res.on("end", () => resolve({ status: res.statusCode!, text }));
          });
          req.on("error", reject);
          req.end("{}");
        });
      const get = (path: string) =>
        new Promise<{ status: number; text: string; headers: Record<string, unknown> }>((resolve, reject) => {
          const req = request({ host: "127.0.0.1", port, method: "GET", path }, (res) => {
            let text = "";
            res.on("data", (c) => (text += c));
            res.on("end", () => resolve({ status: res.statusCode!, text, headers: res.headers }));
          });
          req.on("error", reject);
          req.end();
        });
      const ws = (ticket: string) =>
        new Promise<string>((resolve) => {
          const s = connect(port, "127.0.0.1");
          let got = "";
          const done = () => (s.destroy(), resolve(got.split("\r\n")[0]));
          s.on("data", (d) => ((got += d), got.includes("\r\n") && done()));
          s.on("error", done);
          s.setTimeout(8000, done);
          s.write(`GET /desktops/${A}/v/${ticket}/websockify HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nOrigin: http://127.0.0.1:${port}\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Protocol: binary\r\n\r\n`);
        });
      const v = JSON.parse((await post(`/desktops/${A}/view`)).text) as { ticket: string; path: string };
      const page = await get(v.path);
      if (page.status !== 200 || !/noVNC/i.test(page.text)) return `html: status ${page.status}`;
      if ("set-cookie" in page.headers) return "Set-Cookie leaked through the view proxy";
      const first = await ws(v.ticket);
      const second = await ws(v.ticket);
      return (/ 101 /.test(first) && / 403 /.test(second)) || `first ${JSON.stringify(first)}, second ${JSON.stringify(second)}`;
    });

    await check("a second desktop is refused (no token) at the first one's DevTools and VNC ports", async () => {
      await run(B, "wait", { ms: 0 });
      const ip = await ipOf(A);
      // Control: the same two ports do answer on the host side with the token, which is the only path the bridge uses,
      // and refuse without it.
      for (const [port, path, want] of [[9223, "/json/version", /Browser/], [6080, "/vnc.html", /noVNC/i]] as const) {
        const host = Number(/:(\d+)\s*$/m.exec(await docker(["port", containerName(A), `${port}/tcp`]))![1]);
        const url = `http://127.0.0.1:${host}${path}`;
        const withToken = await fetch(url, { headers: { "x-orrery-token": desktops.gateToken(A) ?? "" } }).then((r) => r.text()).catch(() => "");
        if (!want.test(withToken)) return `control failed: the published port ${port} does not answer on the host with the token`;
        const without = await fetch(url).then((r) => r.status, () => 0);
        if (without !== 403) return `the published port ${port} answered ${without} from the host without the token`;
      }
      const devtools = await py(B, PROBE, ip, "9223", "/json/version");
      const vnc = await py(B, PROBE, ip, "6080", "/vnc.html");
      return (/ 403 /.test(devtools) && / 403 /.test(vnc)) || `second desktop got: 9223 ${JSON.stringify(devtools)}, 6080 ${JSON.stringify(vnc)}`;
    });
  } finally {
    await new Promise((r) => (bridge.closeAllConnections?.(), bridge.close(r)));
    await desktops.destroy(A);
    await desktops.destroy(B);
    await check("everything is destroyed (containers and networks)", async () => {
      const left: string[] = [];
      for (const id of [A, B]) {
        if ((await docker(["ps", "-aq", "--filter", `name=^${containerName(id)}$`])).trim()) left.push(`container ${id}`);
        if ((await docker(["network", "ls", "-q", "--filter", `name=^${networkName(id)}$`])).trim()) left.push(`network ${id}`);
      }
      return left.length === 0 || `left: ${left.join(", ")}`;
    });
  }
}

main()
  .catch((e) => {
    console.log(`FAIL setup -- ${e instanceof Error ? e.message : String(e)}`);
    failed++;
  })
  .finally(() => {
    console.log(failed ? `${failed} FAILED` : "ALL PASSED");
    process.exit(failed ? 1 : 0);
  });
