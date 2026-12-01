import { PrismaClient } from "@prisma/client";
import { test, expect } from "./fixtures";
import { DB_URL } from "./helpers";

// The ingest call is stubbed to fail (a real one needs an embedder, which differs between the suite and --live), so
// "fails cleanly" is covered the same everywhere. The document row for the list/delete part is seeded straight into the suite's DB.
test("create a knowledge base, see a failed upload report an error, list and delete a document, delete the KB", async ({ page, request }) => {
  const name = `KB sanity ${Date.now()}`;
  const filename = "seeded-notes.txt";
  const db = new PrismaClient({ datasources: { db: { url: DB_URL } } });
  const kbs = async () => (await (await request.get("/api/kb")).json()) as Array<{ id: string; name: string }>;
  try {
    await page.goto("/kb");
    await page.waitForLoadState("networkidle");

    await page.getByRole("button", { name: "New", exact: true }).click();
    await page.getByPlaceholder("KB name").fill(name);
    await page.getByPlaceholder("Description").fill("made by the sanity suite");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page.getByRole("heading", { name })).toBeVisible();
    await expect(page.getByRole("button", { name: new RegExp(name) })).toContainText("0 documents");
    const id = (await kbs()).find((k) => k.name === name)!.id;

    // The server answers 502 and the page says so instead of listing a half-made document.
    await page.route("**/api/kb/*/ingest", (route) => route.fulfill({ status: 502, contentType: "application/json", body: JSON.stringify({ error: "embedder unavailable" }) }));
    await page.locator('input[type="file"]').setInputFiles({ name: "upload.txt", mimeType: "text/plain", buffer: Buffer.from("hello knowledge base") });
    await expect(page.getByText("Failed to upload 1 file.")).toBeVisible();
    await expect(page.getByText("No documents yet. Upload some to get started.")).toBeVisible();
    expect(await db.document.count({ where: { kbId: id } })).toBe(0);
    await page.unroute("**/api/kb/*/ingest");

    await db.document.create({ data: { kbId: id, filename, content: "seeded", chunks: "[]" } });
    await page.reload();
    await page.getByRole("button", { name: new RegExp(name) }).click();
    await expect(page.getByText(filename)).toBeVisible();
    await expect(page.getByRole("heading", { name: "Documents (1)" })).toBeVisible();

    page.once("dialog", (d) => d.accept());
    await page.getByTitle("Delete document").click();
    await expect(page.getByText(filename)).toHaveCount(0);
    expect(await db.document.count({ where: { kbId: id } })).toBe(0);

    page.once("dialog", (d) => d.accept());
    await page.getByTitle("Delete KB").click();
    await expect(page.getByRole("button", { name: new RegExp(name) })).toHaveCount(0);
    expect((await kbs()).some((k) => k.id === id)).toBe(false);
  } finally {
    for (const k of (await kbs()).filter((k) => k.name === name)) await request.delete(`/api/kb/${k.id}`);
    await db.$disconnect();
  }
});
