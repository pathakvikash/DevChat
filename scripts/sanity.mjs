// `npm run sanity`: did the latest change break anything? Runs each step in order, stops on the first failure.
// Flags: --quick (skip the build)  --live (also run @live specs)  --update (update visual baselines)  --e2e (DB reset + Playwright only)
// --update-lint-baseline rewrites scripts/eslint-baseline.json from src/ and e2e/, then runs only the lint step.
// --brief sends every step's output to .next-sanity.log and prints one line per step plus the failed tests
// (what an agent or CI needs). --changed runs only the specs that differ from main.
// Anything else is passed to Playwright, e.g. `npm run sanity -- --e2e -g "Stop"`.
// Playwright runs as N parallel shards (default min(2, half the cores), at most 3; --shards=N or SANITY_SHARDS), each with its
// own port, dist dir, DB, auth file and output folder. Explicit spec files, -g, --shard or --changed run one shard unless
// --shards=N is given; --shards=1 is the old run.
import { spawn, spawnSync } from "node:child_process";
import { appendFileSync, cpSync, existsSync, mkdirSync, openSync, readFileSync, readdirSync, rmSync, writeFileSync, writeSync } from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PORT = Number(process.env.SANITY_PORT ?? 3210); // must match playwright.config.ts
const LINT_BASELINE = path.join(root, "scripts", "eslint-baseline.json");

const flags = new Set(["--quick", "--live", "--update", "--e2e", "--update-lint-baseline", "--brief", "--changed"]);
const argv = process.argv.slice(2);
const has = (f) => argv.includes(f);
const lintOnly = has("--update-lint-baseline");
const shardsFlag = argv.find((a) => a.startsWith("--shards="))?.slice(9);
const passthrough = argv.filter((a) => !flags.has(a) && !a.startsWith("--shards="));
// Spec files, -g and --shard pick tests by hand: one shard unless --shards=N is given. Default 2, at most 3: every
// shard is a `next dev` whose Turbopack compiles on all cores, and 4 of them took a 10-core machine to a load of 200.
const MAX_SHARDS = 3;
const picksTests = has("--changed") || passthrough.some((a) => !a.startsWith("-") || /^(-g|--grep|--shard)(=|$)/.test(a));
const wanted = Number(shardsFlag ?? process.env.SANITY_SHARDS) || (picksTests ? 1 : Math.min(2, Math.max(1, Math.floor(os.availableParallelism() / 2))));
const shardCount = Math.min(MAX_SHARDS, Math.max(1, wanted));
if (wanted > MAX_SHARDS) console.log(`--shards=${wanted} clamped to ${MAX_SHARDS}: more dev servers overload the machine.`);

// Next's dist dir for the suite (must match playwright.config.ts). It gets deleted below, so refuse anything but a
// plain `.next-sanity…` folder name: "", "." and ".." would resolve to the repo itself.
const DIST = process.env.SANITY_DIST_DIR_OVERRIDE || ".next-sanity";
if (!/^\.next-sanity[\w-]*$/.test(DIST)) {
  console.error(`SANITY_DIST_DIR_OVERRIDE must look like ".next-sanity-3215", got "${DIST}". Nothing was touched.`);
  process.exit(1);
}

// One entry per Playwright process. A single shard keeps the names of the old single run.
const shards = Array.from({ length: shardCount }, (_, i) =>
  shardCount === 1
    ? { i, port: PORT, dist: DIST, db: "sanity.db", auth: "e2e/.auth/user.json", out: "test-results" }
    : { i, port: PORT + i, dist: `${DIST}-s${i}`, db: `sanity-s${i}.db`, auth: `e2e/.auth/user-s${i}.json`, out: `test-results-s${i}`, blob: `blob-report/s${i}` },
);

const LOG = path.join(root, `${DIST}.log`);
const JSON_REPORT = path.join(root, `${DIST}-report.json`);
const logFd = has("--brief") ? openSync(LOG, "w") : null;
const run = (cmd, args, env = process.env) =>
  spawnSync(cmd, args, { cwd: root, stdio: logFd ? ["ignore", logFd, logFd] : "inherit", env }).status === 0;

const capture = (args) => {
  const r = spawnSync("git", args, { cwd: root, encoding: "utf8" });
  return r.status === 0 ? r.stdout.trim() : null;
};

function changedLintTargets() {
  const base = capture(["merge-base", "main", "HEAD"]) ?? capture(["merge-base", "origin/main", "HEAD"]);
  if (!base) throw new Error("no `main` branch to compare against");
  const changed = capture(["diff", "--name-only", "--diff-filter=ACMR", base]) ?? "";
  const untracked = capture(["ls-files", "--others", "--exclude-standard"]) ?? "";
  return [...new Set(`${changed}\n${untracked}`.split("\n"))].filter(
    (f) => /\.(m?[jt]sx?|cjs)$/.test(f) && existsSync(path.join(root, f)),
  );
}

// eslint --format json; paths come back relative to the repo with forward slashes, as git prints them.
function eslintJson(targets) {
  const r = spawnSync("npx", ["eslint", "--quiet", "--format", "json", ...targets], { cwd: root, encoding: "utf8" });
  if (!r.stdout) throw new Error(`eslint printed no JSON: ${r.stderr}`);
  return JSON.parse(r.stdout).map((f) => ({
    file: path.relative(root, f.filePath).split(path.sep).join("/"),
    errors: f.errorCount,
    messages: f.messages,
  }));
}

function updateLintBaseline() {
  const rows = eslintJson(["src", "e2e"]).filter((r) => r.errors > 0).sort((a, b) => a.file.localeCompare(b.file));
  writeFileSync(LINT_BASELINE, JSON.stringify(Object.fromEntries(rows.map((r) => [r.file, r.errors])), null, 2) + "\n");
  console.log(`wrote ${rows.length} file(s) with lint errors to scripts/eslint-baseline.json`);
}

// Fails only a changed file that has more errors than its baseline entry (missing = 0).
function lint() {
  if (lintOnly) updateLintBaseline();
  const files = changedLintTargets();
  if (files.length === 0) {
    console.log("no changed JS/TS files vs main");
    return true;
  }
  const baseline = existsSync(LINT_BASELINE) ? JSON.parse(readFileSync(LINT_BASELINE, "utf8")) : {};
  console.log(`eslint --quiet on ${files.length} changed file(s), against scripts/eslint-baseline.json`);
  const offenders = eslintJson(files).filter((r) => r.errors > (baseline[r.file] ?? 0));
  for (const r of offenders) {
    console.log(`\n${r.file}: ${r.errors} error(s), baseline ${baseline[r.file] ?? 0}`);
    for (const m of r.messages) console.log(`  ${m.line}:${m.column}  ${m.message.split("\n")[0]}  ${m.ruleId ?? ""}`);
  }
  if (offenders.length > 0) console.log(`\n${offenders.length} file(s) have new lint errors. Fix them; only --update-lint-baseline rewrites the baseline.`);
  return offenders.length === 0;
}

// The ONLY databases this suite may touch (prisma/sanity*.db). The server and the CLI both get one explicitly.
function resetTestDb(dbFile) {
  const SANITY_DB = path.join(root, "prisma", dbFile);
  const env = { ...process.env, DATABASE_URL: `file:${SANITY_DB}` };
  for (const suffix of ["", "-journal", "-wal", "-shm"]) rmSync(SANITY_DB + suffix, { force: true });
  // Worktrees can share one node_modules: a client generated from another branch's schema fails every chat load.
  const generated = path.join(root, "node_modules/.prisma/client/schema.prisma");
  const stale = !existsSync(generated) || readFileSync(generated, "utf8") !== readFileSync(path.join(root, "prisma/schema.prisma"), "utf8");
  if (stale && !run("npx", ["prisma", "generate"], env)) return false;
  return run("npx", ["prisma", "migrate", "deploy"], env);
}

function portInUse(port) {
  return new Promise((resolve) => {
    const s = net.connect({ port, host: "127.0.0.1" });
    s.once("connect", () => (s.destroy(), resolve(true)));
    s.once("error", () => resolve(false));
  });
}

// Waits (at most 3 minutes) until the shard's dev server answers on /login, as Playwright's own webServer check does.
async function serverUp(port) {
  for (let t = Date.now(); Date.now() - t < 180_000; await new Promise((r) => setTimeout(r, 1000))) {
    if (await fetch(`http://127.0.0.1:${port}/login`).then((r) => r.ok, () => false)) return;
  }
}

let pwReport = null; // { failed, flaky } test names from Playwright's JSON report, for the summary

// "unexpected" = failed, "flaky" = passed only on a retry. Top-level suites are files; deeper ones are describe blocks.
function readReport(file) {
  const out = { failed: [], flaky: [] };
  const walk = (suite, titles) => {
    for (const sp of suite.specs ?? []) {
      for (const t of sp.tests) {
        const name = `[${t.projectName}] › ${sp.file}:${sp.line}:${sp.column} › ${[...titles, sp.title].join(" › ")}`;
        if (t.status === "unexpected") out.failed.push(name);
        else if (t.status === "flaky") out.flaky.push(name);
      }
    }
    for (const c of suite.suites ?? []) walk(c, [...titles, c.title]);
  };
  const json = JSON.parse(readFileSync(file, "utf8"));
  for (const f of json.suites) walk(f, []);
  // The setup test runs once per shard, so the same name can repeat.
  return { failed: [...new Set(out.failed)], flaky: [...new Set(out.flaky)], stats: json.stats };
}

// Runs one shard; its output lines get a "[s<i>] " prefix, on the terminal or (--brief) in the log.
// `info` collects what the summary needs when a shard dies without a failed test of its own (e.g. webServer timeout).
const children = new Set();
const deadShards = []; // { tag, tail } of shards that exited non-zero without printing a failed test
// A killed parent must not leave `next dev` servers holding ports: forward the signal to each shard's process group.
for (const sig of ["SIGINT", "SIGTERM"]) {
  process.on(sig, () => {
    for (const c of children) try { process.kill(-c.pid, sig); } catch {}
    process.exit(1);
  });
}

function runShard(args, env, tag) {
  return new Promise((resolve) => {
    const child = spawn("npx", args, { cwd: root, env, stdio: ["ignore", "pipe", "pipe"], detached: true });
    children.add(child);
    const info = { tag, tail: [], sawFailure: false };
    for (const stream of [child.stdout, child.stderr]) {
      let rest = "";
      const emit = (l) => {
        info.tail = [...info.tail.slice(-29), l];
        if (/^\s+\d+\) \[/.test(l)) info.sawFailure = true;
        if (logFd) writeSync(logFd, `${tag} ${l}\n`);
        else console.log(`${tag} ${l}`);
      };
      stream.on("data", (d) => {
        const lines = (rest + d).split("\n");
        rest = lines.pop();
        lines.forEach(emit);
      });
      stream.on("end", () => rest && emit(rest));
    }
    child.on("exit", (code) => {
      children.delete(child);
      if (code !== 0 && !info.sawFailure) deadShards.push(info);
      resolve(code === 0);
    });
  });
}

async function playwright() {
  const args = ["playwright", "test", ...passthrough];
  if (has("--update")) args.push("--update-snapshots=changed");
  if (has("--changed")) args.push("--only-changed=main");
  // A broken setup fails everything: stop after 10 instead of running the whole suite for an hour.
  if (!passthrough.some((a) => a.startsWith("--max-failures") || a === "-x")) args.push("--max-failures=10");
  const envFor = (s) => ({
    ...process.env,
    SANITY_LIVE: has("--live") ? "1" : "",
    SANITY_PORT: String(s.port),
    SANITY_DIST_DIR_OVERRIDE: s.dist,
    SANITY_DB: s.db,
    SANITY_AUTH_FILE: s.auth,
    SANITY_OUTPUT_DIR: s.out,
    ...(s.blob ? { SANITY_BLOB_DIR: s.blob } : { SANITY_JSON: JSON_REPORT }),
  });
  if (shards.length === 1) {
    rmSync(JSON_REPORT, { force: true });
    const ok = run("npx", args, envFor(shards[0]));
    if (existsSync(JSON_REPORT)) pwReport = readReport(JSON_REPORT);
    return ok;
  }
  rmSync(path.join(root, "blob-report"), { recursive: true, force: true });
  // Staggered: the next shard starts once this one's server answers, so the first (heavy) compiles do not overlap.
  const runs = [];
  for (const s of shards) {
    const shardRun = runShard([...args, `--shard=${s.i + 1}/${shards.length}`], envFor(s), `[s${s.i}]`);
    runs.push(shardRun);
    if (s.i < shards.length - 1) await Promise.race([serverUp(s.port), shardRun]); // a dead shard must not cost 3 minutes
  }
  const oks = await Promise.all(runs);
  // One HTML report and one JSON from every shard's blob, so `npm run sanity:ui` and the summary cover all tests.
  const all = path.join(root, "blob-report", "all");
  mkdirSync(all, { recursive: true });
  for (const s of shards) {
    const dir = path.join(root, s.blob);
    for (const f of existsSync(dir) ? readdirSync(dir) : []) cpSync(path.join(dir, f), path.join(all, `s${s.i}-${f}`));
  }
  rmSync(JSON_REPORT, { force: true });
  const env = { ...process.env, PLAYWRIGHT_HTML_OPEN: "never", PLAYWRIGHT_JSON_OUTPUT_NAME: JSON_REPORT };
  const merged = spawnSync("npx", ["playwright", "merge-reports", "--reporter=html,json", all], { cwd: root, env, stdio: "ignore" });
  if (merged.status === 0 && existsSync(JSON_REPORT)) pwReport = readReport(JSON_REPORT);
  else console.log("merge-reports failed: no combined report or failed/flaky list; see each shard's output above.");
  return oks.every(Boolean);
}

const steps = [
  { name: "typecheck", run: () => run("npx", ["tsc", "--noEmit", "-p", "."]), skip: has("--e2e") },
  { name: "eslint (changed files)", run: lint, skip: has("--e2e") },
  { name: "vitest", run: () => run("npx", ["vitest", "run"]), skip: has("--e2e") },
  { name: "next build", run: () => run("npx", ["next", "build"]), skip: has("--e2e") || has("--quick") },
  { name: "reset test DB", run: () => shards.every((s) => resetTestDb(s.db)) },
  { name: "playwright", run: playwright },
];

// A leftover server on the port could run stale code against a DB we are about to rebuild.
for (const s of lintOnly ? [] : shards) {
  if (await portInUse(s.port)) {
    console.error(`Port ${s.port} is already in use. Stop that server (it may be an old sanity server) and re-run.`);
    process.exit(1);
  }
}

// Next writes route types into the dist dir that `tsc` also reads; stale ones from another branch fail the typecheck.
// Every shard dist dir goes, whatever the shard count of the last run.
if (!has("--e2e") && !lintOnly) for (const d of [DIST, ...Array.from({ length: MAX_SHARDS }, (_, i) => `${DIST}-s${i}`)]) rmSync(path.join(root, d), { recursive: true, force: true });

const results = [];
for (const step of steps) {
  if (step.skip || (lintOnly && !step.name.startsWith("eslint"))) {
    results.push({ name: step.name, status: "skipped", secs: 0 });
    continue;
  }
  console.log(`\n=== ${step.name} ===`);
  const t0 = Date.now();
  let ok = false;
  try {
    ok = await step.run();
  } catch (e) {
    console.error(e instanceof Error ? e.message : e);
  }
  results.push({ name: step.name, status: ok ? "pass" : "FAIL", secs: (Date.now() - t0) / 1000 });
  if (!ok) break;
}

console.log("\n=== sanity summary ===");
const width = Math.max(...steps.map((s) => s.name.length));
for (const r of results) console.log(`${r.name.padEnd(width)}  ${r.status.padEnd(7)}  ${r.secs.toFixed(1)}s`);
const failed = results.find((r) => r.status === "FAIL");
for (const s of steps.slice(results.length)) console.log(`${s.name.padEnd(width)}  not run`);
const total = results.reduce((n, r) => n + r.secs, 0);
// One JSON line per run in a git-ignored file, so a slow step or a shrinking test count shows up next to the last run.
// Never lets the history break a run; compares only with the latest passing run that used the same flags.
const fmt = (s) => `${Math.floor(s / 60)}m${String(Math.round(s % 60)).padStart(2, "0")}s`;
let line = `total ${fmt(total)}`;
if (!lintOnly) {
  const st = pwReport?.stats;
  const playwright = st ? { passed: st.expected, failed: st.unexpected, flaky: st.flaky, skipped: st.skipped } : null;
  try {
    const HISTORY = path.join(root, ".sanity-history.jsonl");
    const mine = JSON.stringify(argv);
    const prev = (existsSync(HISTORY) ? readFileSync(HISTORY, "utf8").trim().split("\n") : [])
      .map((l) => { try { return JSON.parse(l); } catch { return null; } }) // a corrupt line is skipped
      .filter((r) => r?.ok && JSON.stringify(r.args) === mine)
      .pop();
    appendFileSync(HISTORY, JSON.stringify({ at: new Date().toISOString(), args: argv, ok: !failed, shards: shardCount, totalSecs: Math.round(total), steps: Object.fromEntries(results.map((r) => [r.name, { status: r.status, secs: Math.round(r.secs) }])), playwright }) + "\n");
    if (prev) line += `, previous ${fmt(prev.totalSecs)}`;
  } catch (e) {
    line += ` (history not written: ${e instanceof Error ? e.message : e})`;
  }
  if (playwright) line += `, playwright ${playwright.passed} passed / ${playwright.failed} failed${playwright.flaky ? ` / ${playwright.flaky} flaky` : ""} / ${playwright.skipped} skipped`;
}
console.log(line);
if (pwReport?.flaky.length) console.log(`\nflaky (passed only on retry):\n${pwReport.flaky.map((t, i) => `${i + 1}) ${t}`).join("\n")}`);
if (failed) {
  if (logFd) {
    const log = readFileSync(LOG, "utf8").split("\n");
    const tests = pwReport?.failed.length
      ? pwReport.failed
      : [...new Set(log.filter((l) => /^(\[s\d+\])?\s+\d+\) \[/.test(l)).map((l) => l.trim().replace(/ ─+$/, "")))];
    console.log(tests.length ? `\n${tests.map((t, i) => `${i + 1}) ${t}`).join("\n")}` : `\n${log.slice(-30).join("\n")}`);
    for (const d of deadShards) console.log(`\n${d.tag} exited with an error and no failed test (setup or server problem), last lines:\n${d.tail.join("\n")}`);
    console.log(`\nFull output: ${LOG}`);
  } else if (pwReport?.failed.length) {
    console.log(`\n${pwReport.failed.map((t, i) => `${i + 1}) ${t}`).join("\n")}`);
  }
  console.log(`\nFAILED at "${failed.name}". For Playwright failures: npm run sanity:ui (report + traces).`);
  process.exit(1);
}
console.log("\nAll sanity checks passed.");
