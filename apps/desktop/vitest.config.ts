import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";
const src = fileURLToPath(new URL("../../src", import.meta.url));
export default defineConfig({
  resolve: { alias: { "@os": src, "@": src } },
  test: { include: ["tests/**/*.test.ts"], environment: "node" },
});
