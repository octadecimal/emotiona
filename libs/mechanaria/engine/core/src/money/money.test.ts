import { describe, expect, it } from "vitest";
import { sessionSchema } from "../wire/index.ts";
import { formatMoney, languagesForIntl } from "./index.ts";

/** With the spaces of a language, which are not the plain one, as plain ones. */
const written = (amount: string, currency: string, language: string) =>
  formatMoney(amount, { currency, language }).replaceAll(/\s/g, " ");

describe("money as the player reads it", () => {
  it("is in the language and the currency of the session", () => {
    expect(written("123456", "USD", "en")).toBe("$1,234.56");
    expect(written("123456", "EUR", "en")).toBe("€1,234.56");
    expect(written("123456", "USD", "de")).toBe("1.234,56 $");
    expect(written("123456", "EUR", "de")).toBe("1.234,56 €");
  });

  it("keeps every digit of the minor units", () => {
    expect(written("0", "USD", "en")).toBe("$0.00");
    expect(written("5", "USD", "en")).toBe("$0.05");
    expect(written("300", "USD", "en")).toBe("$3.00");
  });

  // Intl alone would write IDR, HUF and IQD as whole units.
  it.each([
    ["JPY", "¥1,234,567"],
    ["KWD", "KWD 1,234.567"],
    ["IQD", "IQD 1,234.567"],
    ["IDR", "IDR 12,345.67"],
    ["HUF", "HUF 12,345.67"],
    ["CLF", "CLF 123.4567"],
  ])("has as many digits as ISO 4217 gives %s", (currency, text) => {
    expect(written("1234567", currency, "en")).toBe(text);
  });

  it("is exact for amounts of any size", () => {
    expect(
      written("34028236692093846346337460743176821145501", "USD", "en"),
    ).toBe("$340,282,366,920,938,463,463,374,607,431,768,211,455.01");
  });

  it("is nothing until the session has said its language and currency", () => {
    expect(formatMoney("300", { currency: "", language: "" })).toBe("");
    expect(formatMoney("300", { currency: "USD", language: "" })).toBe("");
    expect(formatMoney("300", { currency: "", language: "en" })).toBe("");
  });

  // The wire lets all of these through, and Intl throws for some of them.
  it.each([
    ["zh-cmn-Hans-CN", ["zh", "en"]],
    ["de-DE-xx", ["de-DE", "de", "en"]],
    ["de-AT", ["de-AT", "de", "en"]],
    ["xx-12", ["xx", "en"]],
  ])("falls back to a shorter tag for %s", (language, languages) => {
    expect(sessionSchema.shape.language.parse(language)).toBe(language);
    expect(languagesForIntl(language)).toEqual(languages);
    expect(written("123456", "EUR", language)).toBe(
      new Intl.NumberFormat(languages, { style: "currency", currency: "EUR" })
        .format(1234.56)
        .replaceAll(/\s/g, " "),
    );
  });

  it("is in English for a language that nobody knows", () => {
    expect(written("123456", "USD", "xx")).toBe("$1,234.56");
  });
});
