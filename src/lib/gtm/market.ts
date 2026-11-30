/** Which markets we may collect and contact in. The list is the caller's; the rules are fixed. */

const DEFAULT_MARKET = "IN";

/** "IN, gb" -> ["IN", "GB"]. Empty input falls back to the default market. */
export function parseMarkets(v: string): string[] {
  const codes = v
    .split(",")
    .map((s) => s.trim().toUpperCase())
    .filter(Boolean);
  const unique = [...new Set(codes)];
  return unique.length > 0 ? unique : [DEFAULT_MARKET];
}

export const isOperatingMarket = (code: unknown, markets: string[]): boolean =>
  typeof code === "string" && markets.includes(code.trim().toUpperCase());

/** Both checked: the company is who we sell to, the person is whose data we process. */
export function isCollectable(
  companyCountry: string,
  personCountry: string,
  markets: string[],
): boolean {
  return isOperatingMarket(companyCountry, markets) && isOperatingMarket(personCountry, markets);
}

/** Clamps rather than throws: a model-proposed foreign geo is a logged override, not a crash. */
export function pinGeo(
  requested: string | null | undefined,
  markets: string[],
): { geo: string; overriddenFrom?: string } {
  const code = typeof requested === "string" ? requested.trim().toUpperCase() : "";
  if (isOperatingMarket(code, markets)) return { geo: code };
  const home = markets[0] ?? DEFAULT_MARKET;
  return code ? { geo: home, overriddenFrom: code } : { geo: home };
}

/** One sentence for every prompt and panel, so the constraint cannot drift between copies. */
export function marketContext(markets: string[]): string {
  const list = markets.join(", ");
  return (
    `Operate only in these markets: ${list}. Every segment, every organisation and every ` +
    `person you propose must be located in one of them. Do not propose segments elsewhere, ` +
    `and do not suggest expanding the market: that is a decision for the operator, not for you.`
  );
}
