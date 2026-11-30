/** Uploaded rows become `RawPersonRecord`s and run the same mapper, validator and sifter. */
import type { RawPersonRecord } from "./types";

/** RFC-4180-ish: quoted fields, escaped quotes, and newlines inside quotes. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;

  const src = text.replace(/^﻿/, "").replace(/\r\n?/g, "\n");

  for (let i = 0; i < src.length; i++) {
    const c = src[i]!;
    if (inQuotes) {
      if (c === '"') {
        if (src[i + 1] === '"') { field += '"'; i++; }
        else inQuotes = false;
      } else field += c;
      continue;
    }
    if (c === '"') { inQuotes = true; continue; }
    if (c === ",") { row.push(field); field = ""; continue; }
    if (c === "\n") { row.push(field); rows.push(row); row = []; field = ""; continue; }
    field += c;
  }
  if (field.length > 0 || row.length > 0) { row.push(field); rows.push(row); }
  return rows.filter((r) => r.some((cell) => cell.trim() !== ""));
}

/** Header spellings we accept, in priority order. First match wins. */
const COLUMNS: { field: keyof RawPersonRecord; names: string[] }[] = [
  { field: "first_name", names: ["first name", "firstname", "first", "given name", "contact first name"] },
  { field: "last_name", names: ["last name", "lastname", "last", "surname", "family name", "contact last name"] },
  { field: "title", names: ["title", "job title", "position", "role", "designation"] },
  { field: "company_name", names: ["company", "company name", "organisation", "organization", "account", "employer"] },
  { field: "company_domain", names: ["domain", "company domain", "website", "company website", "url", "site"] },
  { field: "linkedin_url", names: ["linkedin", "linkedin url", "linkedin profile", "li url", "profile"] },
  { field: "email", names: ["email", "email address", "work email", "e-mail"] },
  { field: "phone", names: ["phone", "mobile", "phone number", "telephone", "contact number"] },
  { field: "geo", names: ["country", "geo", "location", "country code"] },
  { field: "company_industry", names: ["industry", "sector", "vertical"] },
  { field: "company_size", names: ["employees", "company size", "headcount", "size", "staff"] },
];

const norm = (s: string) => s.trim().toLowerCase().replace(/[_-]+/g, " ").replace(/\s+/g, " ");

export interface ColumnMapping {
  /** Header index for each field we recognised. */
  index: Partial<Record<keyof RawPersonRecord, number>>;
  /** Headers we could not place. Shown to the user rather than silently dropped. */
  unmapped: string[];
}

export function mapColumns(header: string[]): ColumnMapping {
  const normed = header.map(norm);
  const index: ColumnMapping["index"] = {};
  const used = new Set<number>();

  for (const { field, names } of COLUMNS) {
    const at = normed.findIndex((h, i) => !used.has(i) && names.includes(h));
    if (at >= 0) { index[field] = at; used.add(at); }
  }

  // A single "name" column is common in exports; split it rather than rejecting the file.
  if (index.first_name === undefined) {
    const at = normed.findIndex((h, i) => !used.has(i) && (h === "name" || h === "full name" || h === "contact"));
    if (at >= 0) { index.first_name = at; used.add(at); }
  }

  return {
    index,
    unmapped: header.filter((_, i) => !used.has(i)).map((h) => h.trim()).filter(Boolean),
  };
}

export interface CsvImport {
  records: RawPersonRecord[];
  mapping: ColumnMapping;
  /** Rows read, including ones that produced nothing usable. */
  rows: number;
}

/** Permissive here, strict later: the sifter is the single gate for every source. */
export function importCsv(text: string): CsvImport {
  const rows = parseCsv(text);
  // A header-only file has no data rows; the normal path returns rows.length - 1.
  if (rows.length < 2) return { records: [], mapping: { index: {}, unmapped: [] }, rows: 0 };

  const mapping = mapColumns(rows[0]!);
  const records: RawPersonRecord[] = [];

  for (const row of rows.slice(1)) {
    const at = (f: keyof RawPersonRecord): string | undefined => {
      const i = mapping.index[f];
      if (i === undefined) return undefined;
      const v = (row[i] ?? "").trim();
      return v === "" ? undefined : v;
    };

    let first = at("first_name");
    let last = at("last_name");
    // One "name" column: everything before the first space is the given name.
    if (first && !last && /\s/.test(first) && mapping.index.last_name === undefined) {
      const parts = first.split(/\s+/);
      first = parts[0]!;
      last = parts.slice(1).join(" ");
    }

    const rec: RawPersonRecord = {
      ...(first ? { first_name: first } : {}),
      ...(last ? { last_name: last } : {}),
      ...(at("title") ? { title: at("title")! } : {}),
      ...(at("company_name") ? { company_name: at("company_name")! } : {}),
      ...(at("company_domain") ? { company_domain: at("company_domain")! } : {}),
      ...(at("linkedin_url") ? { linkedin_url: at("linkedin_url")! } : {}),
      ...(at("email") ? { email: at("email")! } : {}),
      ...(at("phone") ? { phone: normalisePhone(at("phone")!) } : {}),
      ...(at("geo") ? { geo: at("geo")! } : {}),
      ...(at("company_industry") ? { company_industry: at("company_industry")! } : {}),
      ...(at("company_size") ? { company_size: at("company_size")! } : {}),
    };

    // A domain is required downstream and is often derivable from the email.
    if (!rec.company_domain && rec.email?.includes("@")) {
      const host = rec.email.split("@")[1];
      if (host) rec.company_domain = host;
    }
    if (Object.keys(rec).length > 0) records.push(rec);
  }

  return { records, mapping, rows: rows.length - 1 };
}

/** Spreadsheets mangle numbers. Recover E.164 where the digits allow it. */
function normalisePhone(v: string): string {
  const digits = v.replace(/[^\d+]/g, "");
  if (digits.startsWith("+")) return digits;
  if (digits.length === 10 && /^[6-9]/.test(digits)) return `+91${digits}`;
  if (digits.length === 11 && digits.startsWith("1")) return `+${digits}`;
  return digits ? `+${digits}` : v;
}
