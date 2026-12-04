import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { withUser } from "@/lib/workflows/http";
import { cleanCells, loadTable, parseRowData } from "@/lib/workflows/tables";

type Ctx = { params: Promise<{ id: string; rowId: string }> };

/** `{ data }`: change those cells of one row; the rest stay. An empty value clears a cell. Deleting uses DELETE on the rows route. */
export async function PATCH(req: NextRequest, { params }: Ctx) {
  const { id, rowId } = await params;
  return withUser(async (userId) => {
    const table = await loadTable(userId, id);
    if (!table) return NextResponse.json({ error: "Table not found" }, { status: 404 });
    const row = await prisma.dataTableRow.findFirst({ where: { id: rowId, tableId: id } });
    if (!row) return NextResponse.json({ error: "Row not found" }, { status: 404 });
    const body = (await req.json().catch(() => null)) as { data?: unknown } | null;
    const c = cleanCells(table.columns, body?.data);
    if ("error" in c) return NextResponse.json({ error: c.error }, { status: 400 });
    const data = { ...parseRowData(row.data) };
    for (const [k, v] of Object.entries(c.cells)) {
      if (v === null) delete data[k];
      else data[k] = v;
    }
    const r = await prisma.dataTableRow.update({ where: { id: rowId }, data: { data: JSON.stringify(data) } });
    return NextResponse.json({ id: r.id, key: r.key, status: r.status, data, createdAt: r.createdAt, updatedAt: r.updatedAt });
  });
}
