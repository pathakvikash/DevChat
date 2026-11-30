import { prisma } from "@/lib/db";
import { renderText } from "../template";
import { loadTable, parseRowData } from "../tables";
import { applyGtmRule, type GtmRow, type GtmRule } from "../gtmRun";
import type { CardImpl } from "./index";

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const NOT_A_LIST = "The list is not a list of items. Point it at a list from an earlier card, like {{accounts.items}}";

/** The rows of a list from an earlier card: objects with their columns, a status of `new` unless they carry one. */
function listRows(text: string): GtmRow[] {
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    throw new Error(NOT_A_LIST);
  }
  if (!Array.isArray(v)) throw new Error(NOT_A_LIST);
  return v.filter(isObject).map((o) => ({ ...o, status: typeof o.status === "string" && o.status ? o.status : "new" }));
}

/**
 * The GTM rules: market filter and fit score, compliance screen and channel routing, follow-up timing, segment scoreboard.
 * All code in src/lib/gtm, applied by gtmRun.ts; a model never decides one of them. Reads a table or a list, writes nothing,
 * calls nothing. Whatever it takes out stays in `removed` with the reason.
 */
export const gtmRulesCard: CardImpl = {
  async run(c) {
    const { config, tctx, userId } = c;
    const rule = String(config.rule ?? "accounts") as GtmRule;
    const tableId = String(config.tableId ?? "");
    const tableRows = async (): Promise<GtmRow[]> => {
      const table = await loadTable(userId, tableId);
      if (!table) throw new Error("Table not found");
      const found = await prisma.dataTableRow.findMany({ where: { tableId: table.id }, orderBy: { createdAt: "asc" } });
      return found.map((r) => ({ ...parseRowData(r.data), _rowId: r.id, status: r.status }));
    };
    const fromList = () => {
      const list = renderText(String(config.list ?? ""), tctx).text;
      if (!list.trim()) throw new Error("GTM rules needs a table or a list to work on");
      return listRows(list);
    };
    // `release` checks the list it is given (what was approved) against the whole table, which is read fresh here.
    const rows = rule === "release" ? fromList() : tableId ? await tableRows() : fromList();
    const context = rule === "release" && tableId ? await tableRows() : undefined;
    const market = renderText(String(config.market ?? ""), tctx).text;
    const suppress = renderText(String(config.suppress ?? ""), tctx).text;
    const output = applyGtmRule(rule, rows, { market, suppress, draftField: String(config.draftField ?? ""), ...(context ? { context } : {}) });
    // Nothing left to post: stop here with the reason rather than let the post card send an empty message.
    const stop = rule === "release" && output.count === 0 ? `Nothing to post: ${output.removed.length ? `all ${output.removed.length} approved rows failed the last check` : "no rows were approved"}` : undefined;
    return { output, ...(stop ? { stop } : {}) };
  },
};
