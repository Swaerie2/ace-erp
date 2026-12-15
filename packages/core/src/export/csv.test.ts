import { describe, expect, it } from "vitest";
import { buildCsv, CSV_BOM, csvDays, csvMoney, csvText } from "./csv";

describe("csvText", () => {
  it("leaves plain text alone", () => {
    expect(csvText("ZZ E2E Garden")).toBe("ZZ E2E Garden");
    expect(csvText("")).toBe("");
    expect(csvText("2099-01-31")).toBe("2099-01-31");
  });

  it("quotes a comma, a quote mark and a line break", () => {
    expect(csvText("Smith, J")).toBe('"Smith, J"');
    expect(csvText('The "Big" Garden')).toBe('"The ""Big"" Garden"');
    expect(csvText("line one\nline two")).toBe('"line one\nline two"');
    expect(csvText("line one\r\nline two")).toBe('"line one\r\nline two"');
  });

  it("puts an apostrophe in front of anything a spreadsheet could run as a formula", () => {
    expect(csvText("=SUM(A1:A2)")).toBe("'=SUM(A1:A2)");
    expect(csvText("+27 82 000 0000")).toBe("'+27 82 000 0000");
    expect(csvText("-12")).toBe("'-12");
    expect(csvText("@cmd")).toBe("'@cmd");
    expect(csvText("\tTabbed")).toBe("'\tTabbed");
    expect(csvText("\rReturn")).toBe('"\'\rReturn"');
  });

  it("guards and quotes together", () => {
    expect(csvText('=HYPERLINK("http://example.com","x")')).toBe(
      '"\'=HYPERLINK(""http://example.com"",""x"")"',
    );
  });

  it("keeps unicode names as they are", () => {
    expect(csvText("Zoë Ndlovu-Müller")).toBe("Zoë Ndlovu-Müller");
    expect(csvText("ZZ E2E 日本")).toBe("ZZ E2E 日本");
  });
});

describe("csvMoney", () => {
  it("writes cents as plain rand with a dot and no separators or symbol", () => {
    expect(csvMoney(123456)).toBe("1234.56");
    expect(csvMoney(0)).toBe("0.00");
    expect(csvMoney(5)).toBe("0.05");
    expect(csvMoney(-1230)).toBe("-12.30");
    expect(csvMoney(-5)).toBe("-0.05");
    expect(csvMoney(123456789012)).toBe("1234567890.12");
    expect(csvMoney(Number.MAX_SAFE_INTEGER)).toBe("90071992547409.91");
  });

  it("refuses anything that is not whole cents", () => {
    expect(() => csvMoney(1.5)).toThrow();
    expect(() => csvMoney(Number.NaN)).toThrow();
  });
});

describe("csvDays", () => {
  it("counts a half day as half", () => {
    expect(csvDays(0, 0)).toBe("0");
    expect(csvDays(4, 0)).toBe("4");
    expect(csvDays(4, 1)).toBe("4.5");
    expect(csvDays(4, 2)).toBe("5");
    expect(csvDays(0, 3)).toBe("1.5");
  });
});

describe("buildCsv", () => {
  it("starts with a byte order mark, ends every line with CRLF and has a header row", () => {
    const text = buildCsv(["Name", "Amount"], [["ZZ E2E A", { cents: 1000 }]]);
    expect(text.startsWith(CSV_BOM)).toBe(true);
    expect(CSV_BOM).toBe("\uFEFF");
    expect(text).toBe("\uFEFFName,Amount\r\nZZ E2E A,10.00\r\n");
  });

  it("gives just the header when there are no rows", () => {
    expect(buildCsv(["A", "B"], [])).toBe("\uFEFFA,B\r\n");
  });

  it("does not guard negative money it wrote itself, but does guard text that looks negative", () => {
    expect(buildCsv(["Text", "Money"], [["-5", { cents: -500 }]])).toBe(
      "\uFEFFText,Money\r\n'-5,-5.00\r\n",
    );
  });

  it("escapes every text cell, the header included", () => {
    const text = buildCsv(["Name, full"], [["a\nb"], ['"q"']]);
    expect(text).toBe('\uFEFF"Name, full"\r\n"a\nb"\r\n"""q"""\r\n');
  });
});
