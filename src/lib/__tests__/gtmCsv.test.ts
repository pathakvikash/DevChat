import { describe, it, expect } from "vitest";
import { importCsv, mapColumns, parseCsv } from "@/lib/gtm/csv";

describe("parseCsv", () => {
  it("handles the comma inside a quoted company name", () => {
    const rows = parseCsv('name,company\nPriya,"Vidya Labs, Pvt Ltd"');
    expect(rows[1]).toEqual(["Priya", "Vidya Labs, Pvt Ltd"]);
  });

  it("handles escaped quotes and newlines inside a field", () => {
    const rows = parseCsv('a,b\n"say ""hi""","line one\nline two"');
    expect(rows[1]).toEqual(['say "hi"', "line one\nline two"]);
  });

  it("survives CRLF and a UTF-8 BOM, which is what Excel exports", () => {
    const rows = parseCsv("﻿name,email\r\nPriya,p@co.com\r\n");
    expect(rows[0]).toEqual(["name", "email"]);
    expect(rows[1]).toEqual(["Priya", "p@co.com"]);
  });

  it("drops blank lines rather than emitting empty rows", () => {
    expect(parseCsv("a,b\n\n1,2\n\n")).toHaveLength(2);
  });
});

describe("mapColumns", () => {
  it("accepts the spellings different tools export", () => {
    for (const header of [["First Name"], ["firstname"], ["first_name"], ["Contact First Name"]]) {
      expect(mapColumns(header).index.first_name).toBe(0);
    }
  });

  it("reports columns it could not place instead of silently dropping them", () => {
    const m = mapColumns(["First Name", "Lead Score", "Notes"]);
    expect(m.unmapped).toEqual(["Lead Score", "Notes"]);
  });

  it("does not assign two fields to the same column", () => {
    const m = mapColumns(["email", "email"]);
    expect(m.index.email).toBe(0);
    expect(m.unmapped).toEqual(["email"]);
  });
});

describe("importCsv", () => {
  it("maps a normal export into raw records", () => {
    const out = importCsv(
      "First Name,Last Name,Job Title,Company,Domain,LinkedIn,Email,Country\n" +
        "Priya,Nair,Founder,Vidya Labs,vidyalabs.com,https://linkedin.com/in/priya,priya@vidyalabs.com,IN",
    );
    expect(out.rows).toBe(1);
    expect(out.records[0]).toMatchObject({
      first_name: "Priya", last_name: "Nair", title: "Founder",
      company_domain: "vidyalabs.com", email: "priya@vidyalabs.com", geo: "IN",
    });
  });

  it("splits a single full-name column", () => {
    const out = importCsv("Name,Email\nPriya Nair,priya@vidyalabs.com");
    expect(out.records[0]).toMatchObject({ first_name: "Priya", last_name: "Nair" });
  });

  it("derives the company domain from the email when no domain column exists", () => {
    const out = importCsv("Name,Email\nPriya Nair,priya@vidyalabs.com");
    expect(out.records[0]?.company_domain).toBe("vidyalabs.com");
  });

  it("recovers a phone number a spreadsheet mangled", () => {
    const out = importCsv("Name,Phone\nPriya Nair,98123 45678");
    expect(out.records[0]?.phone).toBe("+919812345678");
  });

  it("leaves an already-international number alone", () => {
    const out = importCsv("Name,Phone\nPriya Nair,+44 7700 900123");
    expect(out.records[0]?.phone).toBe("+447700900123");
  });

  it("returns nothing usable from a header-only file rather than throwing", () => {
    const out = importCsv("First Name,Email");
    expect(out.records).toEqual([]);
    expect(out.rows).toBe(0);
  });

  it("skips empty cells instead of writing empty strings into the record", () => {
    const out = importCsv("First Name,Last Name,Email\nPriya,,priya@co.com");
    expect(out.records[0]).not.toHaveProperty("last_name");
  });
});
