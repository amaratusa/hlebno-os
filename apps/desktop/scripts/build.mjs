import { build } from "esbuild";
import { cpSync, mkdirSync, rmSync } from "node:fs";

rmSync("dist", { recursive: true, force: true });
const common = { bundle: true, platform: "node", target: "node22", sourcemap: false, logLevel: "info", external: ["electron", "electron-updater"] };
await build({ ...common, entryPoints: { "main/main": "src/main/main.ts" }, outdir: "dist" });
await build({ ...common, entryPoints: { "preload/pos": "src/preload/pos.ts", "preload/panel": "src/preload/panel.ts" }, outdir: "dist", format: "cjs" });
mkdirSync("dist/panel", { recursive: true });
cpSync("src/panel", "dist/panel", { recursive: true });
