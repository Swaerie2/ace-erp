import { describe, expect, it } from "vitest";
import {
  AGREEMENT_HEADER,
  buildAgreementSheet,
  monthAllowed,
  parseAgreementFile,
  parseFirstMonth,
  parsePriceCents,
} from "./file";

const ID = "11111111-1111-4111-8111-111111111111";
const HEADER = AGREEMENT_HEADER.join(",");

describe("parseFirstMonth", () => {
  it("reads the ways a month is written, including what Excel turns it into", () => {
    for (const text of [
      "2027-02",
      "2027/02",
      "Feb 2027",
      "February 2027",
      "Feb-27",
      " feb-2027 ",
    ]) {
      expect(parseFirstMonth(text), text).toBe("2027-02");
    }
  });
  it("refuses anything else", () => {
    for (const text of ["", "2027-13", "02/2027", "1/2/2027", "Feb", "Smarch 2027", "2027"]) {
      expect(parseFirstMonth(text), text).toBeNull();
    }
  });
});

describe("parsePriceCents", () => {
  it("reads rand as typed", () => {
    expect(parsePriceCents("650")).toBe(65000);
    expect(parsePriceCents("R 1,234.50")).toBe(123450);
    expect(parsePriceCents("1234.5")).toBe(123450);
  });
  it("refuses a decimal comma, nothing, zero, a minus and words", () => {
    for (const text of ["650,00", "12,50", "", "0", "-5", "abc", "99999999999"]) {
      expect(parsePriceCents(text), text).toBeNull();
    }
  });
});

describe("monthAllowed", () => {
  it("runs from last month to 12 months ahead", () => {
    expect(monthAllowed("2026-11", "2026-12-17")).toBe(true);
    expect(monthAllowed("2027-12", "2026-12-17")).toBe(true);
    expect(monthAllowed("2026-10", "2026-12-17")).toBe(false);
    expect(monthAllowed("2028-01", "2026-12-17")).toBe(false);
    expect(monthAllowed("soon", "2026-12-17")).toBe(false);
  });
});

describe("buildAgreementSheet", () => {
  const sheet = buildAgreementSheet([
    {
      propertyId: ID,
      customerNumber: 7,
      customerName: "=ZZ E2E Formula",
      propertyLabel: "Home, back",
      address: "1 Example Road, Exampleville",
      customerStatus: "ACTIVE",
      billingTiming: "PRE",
    },
  ]);

  it("writes the header, the facts and three empty boxes, with formulas made safe", () => {
    const [header, row] = sheet.replace(/^﻿/, "").split("\r\n");
    expect(header).toBe(HEADER);
    expect(row).toBe(
      `${ID},C-0007,'=ZZ E2E Formula,"Home, back","1 Example Road, Exampleville",Active,In advance,,,`,
    );
  });

  it("can be read back", () => {
    const parsed = parseAgreementFile(sheet.replace(",,,\r\n", ",650,,\r\n"));
    expect(parsed).toEqual({
      rows: [{ line: 2, code: ID, price: "650", description: "", month: "" }],
    });
  });
});

describe("parseAgreementFile", () => {
  it("reads a semicolon file and keeps spreadsheet line numbers across blank rows", () => {
    const text = `Property code;Monthly price;Description;First month\n;;;\n${ID};650;Garden;Feb-27\n`;
    expect(parseAgreementFile(text)).toEqual({
      rows: [{ line: 3, code: ID, price: "650", description: "Garden", month: "Feb-27" }],
    });
  });
  it("needs the property code and price columns, and at least one row", () => {
    expect(parseAgreementFile("Customer,Monthly price\nZZ,1\n")).toHaveProperty("error");
    expect(parseAgreementFile(`${HEADER}\n`)).toHaveProperty("error");
  });
});
