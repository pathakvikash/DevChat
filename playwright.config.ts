import path from "node:path";
import { defineConfig, devices } from "@playwright/test";
import { ENV_ALIASES, PROVIDERS } from "./src/lib/providers";

// SANITY_PORT lets suites in separate worktrees run side by side.
const PORT = Number(process.env.SANITY_PORT ?? 3210);
// Loopback only: this server has the no-password test login, so it must not be reachable from the network.
const HOST = "127.0.0.1";
const live = process.env.SANITY_LIVE === "1";
// Every env var that can make a provider look configured. Blank beats .env files: Next keeps a var set to "".
const providerEnv = Object.fromEntries(
  [...PROVIDERS.flatMap((p) => [p.envKey, p.envBaseUrl]), ...Object.keys(ENV_ALIASES)]
    .filter((name): name is string => Boolean(name))
    .map((name) => [name, ""]),
);
// Sharded runs (scripts/sanity.mjs) give every shard its own auth file, report and output folder.
const AUTH_FILE = process.env.SANITY_AUTH_FILE || "e2e/.auth/user.json";
if (!/^e2e\/\.auth\/user[\w-]*\.json$/.test(AUTH_FILE)) throw new Error(`SANITY_AUTH_FILE must look like "e2e/.auth/user-s1.json", got "${AUTH_FILE}"`);
const storageState = path.join(__dirname, AUTH_FILE);
const OUTPUT_DIR = process.env.SANITY_OUTPUT_DIR || "test-results";
if (!/^test-results[\w-]*$/.test(OUTPUT_DIR)) throw new Error(`SANITY_OUTPUT_DIR must look like "test-results-s1", got "${OUTPUT_DIR}"`);
// An absolute path keeps Prisma from resolving it against the schema folder, and keeps dev.db out of reach.
// SANITY_DIST_DIR_OVERRIDE lets suites in separate worktrees (or beside a stuck server) use their own Next dist dir.
// It is also deleted by scripts/sanity.mjs, so only a plain `.next-sanity…` folder name is accepted (never "", "." or "..").
const DIST = process.env.SANITY_DIST_DIR_OVERRIDE || ".next-sanity";
if (!/^\.next-sanity[\w-]*$/.test(DIST)) throw new Error(`SANITY_DIST_DIR_OVERRIDE must look like ".next-sanity-3215", got "${DIST}"`);
// SANITY_DB picks one shard's file; only a plain `sanity….db` name inside prisma/ is accepted, so dev.db is out of reach.
const DB_FILE = process.env.SANITY_DB || "sanity.db";
if (!/^sanity(-s\d+)?\.db$/.test(DB_FILE)) throw new Error(`SANITY_DB must look like "sanity-s1.db", got "${DB_FILE}"`);
// Where the shard's blob and the summary's JSON go: fixed shapes, so a stray env var cannot make Playwright write elsewhere.
const BLOB_DIR = process.env.SANITY_BLOB_DIR;
if (BLOB_DIR && !/^blob-report\/s\d+$/.test(BLOB_DIR)) throw new Error(`SANITY_BLOB_DIR must look like "blob-report/s1", got "${BLOB_DIR}"`);
const JSON_FILE = process.env.SANITY_JSON;
if (JSON_FILE && (path.dirname(JSON_FILE) !== __dirname || !/^\.next-sanity[\w-]*-report\.json$/.test(path.basename(JSON_FILE)))) {
  throw new Error(`SANITY_JSON must be "<repo>/.next-sanity…-report.json", got "${JSON_FILE}"`);
}
const DB_URL = `file:${path.join(__dirname, "prisma", DB_FILE)}`;

export default defineConfig({
  testDir: "e2e",
  snapshotPathTemplate: "{testDir}/__screenshots__/{testFilePath}/{arg}-{projectName}{-platform}{ext}",
  // One shared DB and one fixed user, so specs run one at a time.
  workers: 1,
  retries: 1,
  timeout: 60_000,
  grepInvert: live ? undefined : /@live/,
  outputDir: OUTPUT_DIR,
  // Shards write blobs that scripts/sanity.mjs merges into one HTML report; SANITY_JSON feeds its failed/flaky summary.
  reporter: BLOB_DIR
    ? [["list"], ["blob", { outputDir: BLOB_DIR }]]
    : [["list"], ["html", { open: "never" }], ...(JSON_FILE ? [["json", { outputFile: JSON_FILE }] as const] : [])],
  expect: {
    timeout: 10_000,
    toHaveScreenshot: { animations: "disabled", caret: "hide", maxDiffPixelRatio: 0.01 },
  },
  use: {
    baseURL: `http://${HOST}:${PORT}`,
    locale: "en-US",
    timezoneId: "UTC",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [
    { name: "setup", testMatch: /auth\.setup\.ts/ },
    {
      name: "desktop",
      testIgnore: /auth\.setup\.ts/,
      use: { ...devices["Desktop Chrome"], viewport: { width: 1280, height: 800 }, storageState },
      dependencies: ["setup"],
    },
    {
      name: "mobile",
      testMatch: /visual\.spec\.ts/,
      use: { ...devices["Desktop Chrome"], viewport: { width: 400, height: 800 }, storageState },
      dependencies: ["setup"],
    },
  ],
  webServer: {
    command: `npx next dev --hostname ${HOST} --port ${PORT}`,
    url: `http://${HOST}:${PORT}/login`,
    reuseExistingServer: true,
    timeout: 180_000,
    // The app logs every failed Ollama lookup (expected here); SANITY_DEBUG=1 shows the server log.
    stdout: process.env.SANITY_DEBUG ? "pipe" : "ignore",
    stderr: process.env.SANITY_DEBUG ? "pipe" : "ignore",
    env: {
      // Playwright sets NODE_ENV=test for itself; the server must run as dev (never production).
      NODE_ENV: "development",
      SANITY_TEST_AUTH: "1",
      // Working folder for the @ files spec (a stand-in for a Claude Code project).
      SANITY_WORKING_FOLDER: path.join(__dirname, "e2e/fixtures/project"),
      DATABASE_URL: DB_URL,
      SANITY_DIST_DIR: DIST,
      AUTH_SECRET: "sanity-suite-secret-not-a-real-secret",
      AUTH_TRUST_HOST: "true",
      GOOGLE_OAUTH_CLIENT_ID: "sanity",
      GOOGLE_OAUTH_CLIENT_SECRET: "sanity",
      // Blank values stop a developer's .env.local from reaching real providers (--live keeps its keys).
      ...(live ? {} : providerEnv),
      TAVILY_API_KEY: "",
      OLLAMA_BASE_URL: live ? process.env.OLLAMA_BASE_URL || "http://localhost:11434" : "http://127.0.0.1:9",
      NEXT_TELEMETRY_DISABLED: "1",
      // An agent desktop that gets no answer from the bridge gives up after this long (the app waits 45 s).
      ORRERY_DESKTOP_CALL_MS: "4000",
    },
  },
});
