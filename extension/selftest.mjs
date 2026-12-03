import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { isValidServer, clampMaxChars, isBridgeMessage, buildMenus, freshPending, scriptErrorMessage, needsApproval, clip, safeTabInfo } from "./lib.js";

assert(isValidServer("https://a.com") && isValidServer("http://localhost:3000"));
assert(!isValidServer("ftp://a.com") && !isValidServer("nope") && !isValidServer("javascript:alert(1)"));
assert.equal(clampMaxChars(undefined), 30000);
assert.equal(clampMaxChars(500), 500);
assert.equal(clampMaxChars(1e9), 100000);
assert.equal(clampMaxChars(-5), 30000);
assert(isBridgeMessage({ ns: "orrery-ext", v: 1, type: "hello" }));
assert(!isBridgeMessage({ ns: "x", v: 1, type: "hello" }) && !isBridgeMessage(null) && !isBridgeMessage({ ns: "orrery-ext", v: 2, type: "a" }));
const d = buildMenus();
assert.deepEqual(d.map((m) => m.id), ["open", "ask"]);
assert.deepEqual(buildMenus([]).map((m) => m.id), ["open", "ask"]);
assert.deepEqual(d[0].contexts, ["page"]);
assert.deepEqual(buildMenus([{ id: "x", title: "X" }]).map((m) => m.title), ["Open Orrery", "Ask Orrery", "X"]);
assert(freshPending({ at: 1000 }, 60000) && !freshPending({ at: 1000 }, 61001) && !freshPending(null, 0));
assert(scriptErrorMessage("chrome://settings", "x").includes("chrome://"));
assert(scriptErrorMessage("https://chromewebstore.google.com/x", "x").includes("Web Store"));
assert(scriptErrorMessage("file:///a.txt", "x").includes("file URLs"));
assert(scriptErrorMessage("https://a.com/x.pdf", "x").includes("PDF"));

assert(needsApproval("listTabs", {}, 1) && needsApproval("readPage", { tabId: 2 }, 1) && needsApproval("readPage", { tabId: 0 }, 1));
assert(!needsApproval("readPage", {}, 1) && !needsApproval("readPage", { tabId: 1 }, 1) && !needsApproval("readPage", { tabId: null }, 1) && !needsApproval("screenshot", {}, 1));

const mf = JSON.parse(readFileSync(new URL("./manifest.json", import.meta.url)));
const files = [mf.side_panel.default_path, mf.background.service_worker, ...Object.values(mf.icons), "panel.js", "panel.css", "lib.js"];
for (const f of files) assert(existsSync(new URL(`./${f}`, import.meta.url)), `missing ${f}`);
assert.equal(clip("a\u202Eb\u2066c\u2069d\u200F", 80), "abcd");
assert.equal(clip("x".repeat(90), 80).length, 81);
const safeTab = safeTabInfo({ title: "t".repeat(250), url: "https://example.test/a?secret=1#part" });
assert.equal(safeTab.title.length, 200);
assert(safeTab.title.endsWith("…"));
assert.equal(safeTab.url, "https://example.test/a");
assert.equal(safeTabInfo({ title: "x", url: "file:///private/doc" }).url, "");
console.log("selftest ok");
