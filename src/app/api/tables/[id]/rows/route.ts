import { NextRequest, NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { withUser } from "@/lib/workflows/http";
import { cleanCells, loadTable, MAX_TABLE_ROWS, parseRowData } from "@/lib/workflows/tables";

type Ctx = { params: Promise<{ id: string }> };
const PAGE = 100;
const MAX_IDS = 1000;

/** SQLite's LIKE is already case-insensitive; Postgres needs `mode`, which only its client has (same rule as chatSearch). */
const contains = (q: string) => ({ contains: q, ...("QueryMode" in Prisma ? { mode: "insensitive" as const } : {}) });

const ids = (v: unknown): string[] | null =>
  Array.isArray(v) && v.length > 0 && v.length <= MAX_IDS && v.every((x) => typeof x === "string") ? (v as string[]) : null;

/** `?status=&q=&cursor=`: 100 rows, newest first. `nextCursor` is the id to pass for the next page. */
export async function GET(req: NextRequest, { params }: Ctx) {
  const { id } = await params;
  return withUser(async (userId) => {
    const table = await loadTable(userId, id);
    if (!table) return NextResponse.json({ error: "Table not found" }, { status: 404 });
    const url = req.nextUrl.searchParams;
    // `status` can repeat: pick mode shows every status a Pick rows card offers.
    const status = url.getAll("status").filter(Boolean);
    // `id` can repeat too: a Pick rows card with `onlyRows` lists just this run's rows. The table is already the user's (above).
    const only = url.getAll("id").filter(Boolean).slice(0, MAX_IDS);
    const q = url.get("q")?.trim();
    const cursor = url.get("cursor");
    const rows = await prisma.dataTableRow.findMany({
      where: { tableId: id, ...(only.length > 0 ? { id: { in: only } } : {}),...(status.length === 1 ? { status: status[0] } : status.length > 1 ? { status: { in: status } } : {}), ...(q ? { data: contains(q) } : {}) },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      // The cursor row starts the page and is dropped here, not with `skip`: if it no longer matches the filter,
      // `skip: 1` would drop a real row instead.
      take: PAGE + 2,
      ...(cursor ? { cursor: { id: cursor } } : {}),
    });
    const after = cursor ? rows.filter((r) => r.id !== cursor) : rows;
    const more = after.length > PAGE;
    const page = after.slice(0, PAGE);
    return NextResponse.json({
      rows: page.map((r) => ({ id: r.id, key: r.key, status: r.status, data: parseRowData(r.data), createdAt: r.createdAt, updatedAt: r.updatedAt })),
      nextCursor: more ? page[page.length - 1].id : null,
    });
  });
}

/** `{ data?, status? }`: add a row by hand (no dedupe key). Empty cells are left out. */
export async function POST(req: NextRequest, { params }: Ctx) {
  const { id } = await params;
  return withUser(async (userId) => {
    const table = await loadTable(userId, id);
    if (!table) return NextResponse.json({ error: "Table not found" }, { status: 404 });
    const body = (await req.json().catch(() => null)) as { data?: unknown; status?: unknown } | null;
    const status = body?.status ?? table.statuses[0];
    if (typeof status !== "string" || !table.statuses.includes(status)) return NextResponse.json({ error: `Status must be one of: ${table.statuses.join(", ")}` }, { status: 400 });
    const c = cleanCells(table.columns, body?.data ?? {});
    if ("error" in c) return NextResponse.json({ error: c.error }, { status: 400 });
    if ((await prisma.dataTableRow.count({ where: { tableId: id } })) >= MAX_TABLE_ROWS) return NextResponse.json({ error: `A table can hold ${MAX_TABLE_ROWS.toLocaleString("en-US")} rows` }, { status: 409 });
    const data = Object.fromEntries(Object.entries(c.cells).filter(([, v]) => v !== null));
    const r = await prisma.dataTableRow.create({ data: { tableId: id, status, data: JSON.stringify(data) } });
    return NextResponse.json({ id: r.id, key: r.key, status: r.status, data, createdAt: r.createdAt, updatedAt: r.updatedAt }, { status: 201 });
  });
}

/** `{ ids, status }`: set the status of those rows. The status must be one of the table's. */
export async function PATCH(req: NextRequest, { params }: Ctx) {
  const { id } = await params;
  return withUser(async (userId) => {
    const table = await loadTable(userId, id);
    if (!table) return NextResponse.json({ error: "Table not found" }, { status: 404 });
    const body = (await req.json().catch(() => null)) as { ids?: unknown; status?: unknown } | null;
    const list = ids(body?.ids);
    if (!list) return NextResponse.json({ error: `Send ids: 1 to ${MAX_IDS} row ids` }, { status: 400 });
    if (typeof body?.status !== "string" || !table.statuses.includes(body.status)) return NextResponse.json({ error: `Status must be one of: ${table.statuses.join(", ")}` }, { status: 400 });
    const r = await prisma.dataTableRow.updateMany({ where: { tableId: id, id: { in: list } }, data: { status: body.status } });
    return NextResponse.json({ updated: r.count });
  });
}

/** `{ ids }`: delete those rows. */
export async function DELETE(req: NextRequest, { params }: Ctx) {
  const { id } = await params;
  return withUser(async (userId) => {
    const table = await loadTable(userId, id);
    if (!table) return NextResponse.json({ error: "Table not found" }, { status: 404 });
    const body = (await req.json().catch(() => null)) as { ids?: unknown } | null;
    const list = ids(body?.ids);
    if (!list) return NextResponse.json({ error: `Send ids: 1 to ${MAX_IDS} row ids` }, { status: 400 });
    const r = await prisma.dataTableRow.deleteMany({ where: { tableId: id, id: { in: list } } });
    return NextResponse.json({ deleted: r.count });
  });
}
