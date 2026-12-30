import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { AiMarkdown } from "@/components/kit/ai-markdown";

const render = (text: string) => renderToStaticMarkup(createElement(AiMarkdown, { text }));

describe("безопасный Markdown в ответах AI", () => {
  it("отображает жирный текст, заголовки и списки", () => {
    const html = render("## Завтра\n\n- **Хлеб** — 7 шт\n* Круассаны\n\n3. Первый\n4. Второй");
    expect(html).toContain('<p class="font-semibold">Завтра</p>');
    expect(html).toContain('<ul class="list-disc space-y-1 pl-5">');
    expect(html).toContain('<strong class="font-semibold">Хлеб</strong>');
    expect(html).toContain("<li>Круассаны</li>");
    expect(html).toContain('<ol start="3"');
    expect(html).not.toContain("**");
  });

  it("сохраняет переносы строк и разделяет абзацы", () => {
    const html = render("Первая строка\r\nВторая строка\n\nДругой абзац");
    expect(html).toContain("<p>Первая строка<br/>Вторая строка</p>");
    expect(html).toContain("<p>Другой абзац</p>");
  });

  it("выводит HTML и ссылки как экранированный текст", () => {
    const html = render('<script>alert(1)</script>\n<img src=x onerror="alert(1)">\n** <b>x</b> **\n- [ссылка](javascript:alert(1))');
    expect(html).not.toMatch(/<(script|img|b|a)[\s>]/);
    expect(html).toContain("&lt;script&gt;");
    expect(html).toContain("&lt;img");
    expect(html).toContain("[ссылка](javascript:alert(1))");
  });

  it("оставляет обычный текст и незакрытую разметку", () => {
    const html = render("Цена 2 * 3 = 6, остаток -5 шт\n**незакрыто\nРоггенмишброт - 18 шт");
    expect(html).toContain("Цена 2 * 3 = 6, остаток -5 шт");
    expect(html).toContain("**незакрыто");
    expect(html).not.toContain("<ul");
  });
});
