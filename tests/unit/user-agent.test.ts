import { describe, expect, it } from "vitest";
import { formatUserAgent } from "@/lib/user-agent";

describe("formatUserAgent", () => {
  it("собирает короткое имя браузера и устройства", () => {
    expect(formatUserAgent(
      "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/149.0.7827.115 Mobile/15E148 Safari/604.1",
    )).toBe("Chrome · iPhone");
    expect(formatUserAgent(
      "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1",
    )).toBe("Safari · iPhone");
    expect(formatUserAgent(
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15",
    )).toBe("Safari · Mac");
    expect(formatUserAgent(
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
    )).toBe("Chrome · Mac");
    expect(formatUserAgent(
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36 Edg/120.0.0.0",
    )).toBe("Edge · Windows");
    expect(formatUserAgent(
      "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/156.0.0.0 Safari/537.36",
    )).toBe("Chrome · Linux");
    expect(formatUserAgent(
      "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36",
    )).toBe("Chrome · Android");
    expect(formatUserAgent(
      "Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1",
    )).toBe("Safari · iPad");
  });

  it("сокращает инструменты и пустые значения", () => {
    expect(formatUserAgent("curl/8.14.1")).toBe("curl");
    expect(formatUserAgent("Wget/1.21.4")).toBe("wget");
    expect(formatUserAgent("HTTPie/3.2.0")).toBe("HTTPie");
    expect(formatUserAgent("PostmanRuntime/7.36.0")).toBe("PostmanRuntime");
    expect(formatUserAgent(null)).toBe("Неизвестное устройство");
    expect(formatUserAgent("")).toBe("Неизвестное устройство");
    expect(formatUserAgent("   ")).toBe("Неизвестное устройство");
  });
});
