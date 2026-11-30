import { prisma } from "@/lib/db";
import { pickStatuses, DEFAULT_MAX_PICK } from "../catalog";
import { loadTable } from "../tables";
import { renderTemplate } from "../template";
import type { CardImpl } from "./index";

/** The row ids of a list from an earlier card (its items carry `_rowId`). Anything that is not such a list offers nothing. */
function onlyIds(template: string, c: Parameters<CardImpl["run"]>[0]): string[] {
  const v = renderTemplate(template, c.tctx).value;
  if (!Array.isArray(v)) return [];
  return [...new Set(v.flatMap((r) => (r && typeof r === "object" && typeof (r as { _rowId?: unknown })._rowId === "string" ? [(r as { _rowId: string })._rowId] : [])))];
}

/**
 * Pick rows pauses the run. This only checks the table and says what to wait for; the runner saves the card and the run
 * as Waiting and stops. The run goes on when `continueRun` (runner.ts) gets the rows the user ticked.
 * With `onlyRows` it offers just the rows of that list (this run's), never other rows that happen to share a status.
 */
export const pickRowsCard: CardImpl = {
  async run(c) {
    const table = await loadTable(c.userId, String(c.config.tableId ?? ""));
    if (!table) throw new Error("Table not found");
    const statuses = pickStatuses(c.config);
    if (statuses.length === 0) throw new Error("Pick rows needs at least one status to offer");
    const only = String(c.config.onlyRows ?? "").trim() ? onlyIds(String(c.config.onlyRows), c) : undefined;
    const offered = await prisma.dataTableRow.count({ where: { tableId: table.id, status: { in: statuses }, ...(only ? { id: { in: only } } : {}) } });
    // Nothing to tick: waiting would only stall the run.
    if (offered === 0) return { output: { items: [], count: 0 }, stop: `No rows to pick in “${table.name}”` };
    return {
      output: undefined,
      wait: {
        tableId: table.id,
        tableName: table.name,
        statuses,
        maxPick: Number(c.config.maxPick) || DEFAULT_MAX_PICK,
        message: String(c.config.message ?? ""),
        sortBy: String(c.config.sortBy ?? ""),
        setStatus: String(c.config.setStatus ?? ""),
        offered,
        ...(only ? { onlyIds: only } : {}),
      },
    };
  },
};
