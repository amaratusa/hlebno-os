import { describe, expect, it } from "vitest";
import { formatRub, kopToInput, parseRubles, sumKop, toKop } from "@/lib/money";

describe("parseRubles", () => {
  it("разбирает суммы без плавающей точки", () => {
    expect(parseRubles("3 000 000")).toBe(300_000_000);
    expect(parseRubles("1500,5")).toBe(150_050);
    expect(parseRubles("0.1")).toBe(10);
    expect(parseRubles("-249.90")).toBe(-24_990);
    expect(parseRubles("2\u00a0400 ₽")).toBe(240_000);
    expect(parseRubles(19.99)).toBe(1999);
  });
  it("отклоняет некорректный ввод", () => {
    for (const s of ["", "abc", "1,234,5", "1.999", "1e5", "--1"]) expect(parseRubles(s)).toBeNull();
  });
  it("0.1 + 0.2 считается точно в копейках", () => {
    expect(sumKop([parseRubles("0,1")!, parseRubles("0,2")!])).toBe(30);
  });
});

describe("formatRub / kopToInput", () => {
  it("форматирует по-русски", () => {
    expect(formatRub(300_000_000).replace(/\s/g, " ")).toBe("3 000 000 ₽");
    expect(formatRub(150_050).replace(/\s/g, " ")).toBe("1 500,50 ₽");
    expect(formatRub(-500)).toMatch(/^−5/);
    expect(formatRub(100, { sign: true })).toMatch(/^\+1/);
    expect(formatRub(null)).toBe("—");
  });
  it("kopToInput обратим parseRubles", () => {
    for (const k of [0, 5, 150_050, -24_990, 300_000_000]) expect(parseRubles(kopToInput(k))).toBe(k);
  });
  it("toKop принимает BigInt и отклоняет небезопасные значения", () => {
    expect(toKop(BigInt(300_000_000))).toBe(300_000_000);
    expect(() => toKop(BigInt("9007199254740993"))).toThrow();
  });
});
