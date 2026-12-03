import { app, BrowserWindow, ipcMain, screen, session, shell, dialog, type WebContents } from "electron";
import { join } from "node:path";
import { Journal } from "./journal";
import { checkPin, hashPin, loadConfig, normalizeServerUrl, publicConfig, saveConfig, validatePin, type KassaConfig } from "./config";
import { queueCounts, statusText } from "./sync";
import { createHardware, describe } from "./hardware";
import type { QueueStatus } from "../shared/hardware";

const PARTITION = "persist:kassa";
/** Отдельного health-эндпоинта нет: 401/403 без входа тоже значит «сервер и база отвечают», 5xx — нет. */
const HEALTH = "/api/v1/pos/bootstrap";
const smoke = process.env.KASSA_SMOKE === "1";

if (!app.requestSingleInstanceLock()) { app.quit(); process.exit(0); }

let cfgFile = "";
let cfg: KassaConfig;
let journal: Journal;
let hw: ReturnType<typeof createHardware>;
let main: BrowserWindow | null = null;
let customer: BrowserWindow | null = null;
let panel: BrowserWindow | null = null;
let quitting = false;
let online = true;
let failedExitPins = 0;
let lockedUntil = 0;

const origin = () => normalizeServerUrl(cfg.serverUrl);

function status(): QueueStatus { return { online, ...queueCounts(journal) }; }
function pushStatus() {
  const s = status();
  for (const w of [main, customer]) {
    if (!w || w.isDestroyed()) continue;
    w.webContents.send("kassa:status", s);
    w.webContents.send("kassa:status-text", { text: statusText(s), online: s.online });
  }
  if (panel && !panel.isDestroyed()) panel.webContents.send("kassa:status-text", { text: online ? null : "Связи с сервером нет", online });
}

/** Связь проверяем сами: navigator.onLine врёт, когда сеть есть, а сервер недоступен. */
async function probe(): Promise<boolean> {
  try {
    const r = await session.fromPartition(PARTITION).fetch(`${origin()}${HEALTH}`, { method: "GET", cache: "no-store", signal: AbortSignal.timeout(5000) });
    return r.status < 500;
  } catch { return false; }
}

function trustedSender(wc: WebContents) {
  try { return new URL(wc.getURL()).origin === origin(); } catch { return false; }
}

function lockDown(w: BrowserWindow, allowOrigin: () => string) {
  const wc = w.webContents;
  wc.setWindowOpenHandler(({ url }) => {
    try { if (new URL(url).origin !== allowOrigin()) void shell.openExternal(url); } catch { /* ignore */ }
    return { action: "deny" };
  });
  wc.on("will-navigate", (e, url) => {
    try { if (new URL(url).origin === allowOrigin() || url.startsWith("file:")) return; } catch { /* ignore */ }
    e.preventDefault();
  });
  wc.on("before-input-event", (e, i) => {
    const k = i.key.toLowerCase();
    if (i.type !== "keyDown") return;
    if (k === "f11" || k === "f12" || (i.control && (k === "w" || k === "r" && i.shift)) || (i.control && i.shift && k === "i") || (i.alt && k === "f4")) e.preventDefault();
    // Ctrl+Shift+Alt+Q — окно выхода (нужен PIN выхода).
    if (i.control && i.shift && i.alt && k === "q") { e.preventDefault(); openPanel("exit"); }
  });
}

function kioskWindow(display = screen.getPrimaryDisplay(), preload?: string) {
  const w = new BrowserWindow({
    x: display.bounds.x, y: display.bounds.y, width: display.bounds.width, height: display.bounds.height,
    kiosk: !smoke, fullscreen: !smoke, frame: false, autoHideMenuBar: true, show: false, backgroundColor: "#f7f2ea", title: "Хлебно Касса",
    webPreferences: {
      partition: PARTITION, contextIsolation: true, nodeIntegration: false, sandbox: true, devTools: !app.isPackaged || smoke,
      preload, additionalArguments: [`--kassa-origin=${origin()}`, `--kassa-version=${app.getVersion()}`],
    },
  });
  w.removeMenu();
  w.on("close", (e) => { if (!quitting) e.preventDefault(); });
  w.once("ready-to-show", () => w.show());
  lockDown(w, origin);
  w.webContents.on("did-finish-load", () => setTimeout(pushStatus, 300));
  return w;
}

async function loadPos() {
  if (!main) return;
  online = await probe();
  try {
    await main.loadURL(`${origin()}/pos`);
    // Сервер не отвечает, но оболочка кассы открылась из кэша (service worker) — работаем офлайн.
  } catch {
    await main.loadFile(join(__dirname, "../panel/panel.html"), { query: { mode: "offline" } });
  }
  pushStatus();
}

function openCustomerDisplay() {
  if (!cfg.customerDisplay) return;
  const displays = screen.getAllDisplays();
  const primary = screen.getPrimaryDisplay();
  const second = displays.find((d) => d.id !== primary.id);
  if (!second && !smoke) return; // второго монитора нет — экран покупателя можно открыть из меню кассы
  customer = kioskWindow(second ?? primary, join(__dirname, "../preload/pos.js"));
  if (!second) { customer.setKiosk(false); customer.setFullScreen(false); customer.setSize(480, 320); customer.setPosition(40, 40); }
  void customer.loadURL(`${origin()}/pos/display`).catch(() => customer?.loadFile(join(__dirname, "../panel/panel.html"), { query: { mode: "offline" } }));
}

function openPanel(mode: "setup" | "exit" | "settings") {
  if (panel && !panel.isDestroyed()) { panel.focus(); return; }
  panel = new BrowserWindow({
    parent: mode === "setup" ? undefined : main ?? undefined, modal: mode !== "setup" && !!main,
    width: 520, height: 520, resizable: false, minimizable: false, frame: true, autoHideMenuBar: true, alwaysOnTop: true, title: "Хлебно Касса",
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, devTools: false, preload: join(__dirname, "../preload/panel.js") },
  });
  panel.removeMenu();
  panel.on("closed", () => { panel = null; if (mode === "setup" && !cfg.exitPin && !quitting) app.quit(); });
  void panel.loadFile(join(__dirname, "../panel/panel.html"), { query: { mode } });
}

function pinGate(pin: string): string | null {
  if (Date.now() < lockedUntil) return `Слишком много попыток. Подождите ${Math.ceil((lockedUntil - Date.now()) / 1000)} с`;
  if (checkPin(pin, cfg.exitPin)) { failedExitPins = 0; return null; }
  if (++failedExitPins >= 5) { failedExitPins = 0; lockedUntil = Date.now() + 60_000; }
  return "Неверный PIN";
}

function applyAutostart() {
  if (process.platform === "win32" || process.platform === "darwin") app.setLoginItemSettings({ openAtLogin: cfg.autostart, args: [] });
}

function registerIpc() {
  ipcMain.handle("panel:state", (e) => (e.senderFrame?.url.startsWith("file:") ? publicConfig(cfg) : null));
  ipcMain.handle("panel:setup", (e, d: { serverUrl: string; pin: string }) => {
    if (cfg.exitPin) return { error: "Касса уже настроена" };
    try { validatePin(d.pin); cfg = { ...cfg, serverUrl: normalizeServerUrl(d.serverUrl), exitPin: hashPin(d.pin) }; } catch (x) { return { error: (x as Error).message }; }
    saveConfig(cfgFile, cfg); applyAutostart();
    panel?.destroy(); panel = null; void start();
    return { ok: true };
  });
  ipcMain.handle("panel:save", (_e, d: { pin: string; serverUrl?: string; autostart?: boolean; customerDisplay?: boolean }) => {
    const bad = pinGate(d.pin); if (bad) return { error: bad };
    try { cfg = { ...cfg, serverUrl: d.serverUrl ? normalizeServerUrl(d.serverUrl) : cfg.serverUrl, autostart: d.autostart ?? cfg.autostart, customerDisplay: d.customerDisplay ?? cfg.customerDisplay }; } catch (x) { return { error: (x as Error).message }; }
    saveConfig(cfgFile, cfg); applyAutostart();
    panel?.destroy(); panel = null;
    app.relaunch(); quitting = true; app.exit(0);
    return { ok: true };
  });
  ipcMain.handle("panel:exit", (_e, pin: string) => {
    const bad = pinGate(pin); if (bad) return { error: bad };
    quitting = true; app.quit();
    return { ok: true };
  });
  ipcMain.handle("panel:retry", async () => { if (await probe()) { online = true; await loadPos(); } });
  ipcMain.handle("panel:cancel", () => { panel?.destroy(); panel = null; });
  ipcMain.handle("kassa:status-request", () => { pushStatus(); });

  // Мост кассы: только со страницы адреса сервера из настроек.
  const guard = (e: { sender: WebContents }) => { if (!trustedSender(e.sender)) throw new Error("Запрещено"); };
  ipcMain.on("kassa:journal:get", (e, k: string) => { e.returnValue = trustedSender(e.sender) ? journal.getItem(String(k)) : null; });
  ipcMain.on("kassa:journal:set", (e, k: string, v: string) => { if (trustedSender(e.sender)) { journal.setItem(String(k), String(v)); pushStatus(); } e.returnValue = null; });
  ipcMain.on("kassa:journal:remove", (e, k: string) => { if (trustedSender(e.sender)) { journal.removeItem(String(k)); pushStatus(); } e.returnValue = null; });
  ipcMain.handle("kassa:hw:list", (e) => { guard(e); return describe(hw); });
  ipcMain.handle("kassa:hw:fiscal", (e, t) => { guard(e); return hw.fiscal.execute(t); });
  ipcMain.handle("kassa:hw:print", (e, d) => { guard(e); return hw.printer.print(d); });
  ipcMain.handle("kassa:hw:drawer", (e) => { guard(e); return hw.drawer.open(); });
  ipcMain.handle("kassa:hw:scales", (e) => { guard(e); return hw.scales.read(); });
}

async function start() {
  main = kioskWindow(screen.getPrimaryDisplay(), join(__dirname, "../preload/pos.js"));
  hw.scanner.onScan((c) => main?.webContents.send("kassa:scan", c));
  await loadPos();
  openCustomerDisplay();
  if (smoke) void smokeReport();
  setInterval(async () => {
    const was = online; online = await probe(); pushStatus();
    if (online && !was) main?.webContents.reload();
  }, 10_000);
  if (app.isPackaged && !smoke && process.env.KASSA_NO_UPDATE !== "1") {
    try {
      const { autoUpdater } = await import("electron-updater");
      autoUpdater.autoDownload = true; autoUpdater.autoInstallOnAppQuit = true; // ставится при следующем выходе, не посреди смены
      await autoUpdater.checkForUpdates();
    } catch { /* обновления — не критично для работы */ }
  }
}

/** Смоук-проверка (KASSA_SMOKE=1): ждём загрузку, снимаем окна, пишем итог и выходим. Только для тестов сборки. */
async function smokeReport() {
  const { writeFileSync, mkdirSync } = await import("node:fs");
  const dir = process.env.KASSA_SMOKE_DIR || join(app.getPath("userData"), "smoke");
  mkdirSync(dir, { recursive: true });
  await new Promise((r) => setTimeout(r, 9000));
  const out: Record<string, unknown> = { online, queue: queueCounts(journal), url: main?.webContents.getURL(), title: main?.webContents.getTitle() };
  out.bridge = await main?.webContents.executeJavaScript("typeof window.hlebnoKassa").catch(() => "n/a");
  const shots: [string, BrowserWindow | null][] = [["pos", main], ["customer", customer]];
  for (const [n, w] of shots) if (w && !w.isDestroyed()) writeFileSync(join(dir, `${n}.png`), (await w.webContents.capturePage()).toPNG());
  writeFileSync(join(dir, "smoke.json"), JSON.stringify(out, null, 2));
  console.log("SMOKE " + JSON.stringify(out));
  quitting = true; app.quit();
}

app.on("second-instance", () => { if (main) { if (main.isMinimized()) main.restore(); main.focus(); } });
app.on("before-quit", () => { quitting = true; });
app.on("window-all-closed", () => { if (quitting) app.quit(); });

app.whenReady().then(async () => {
  const dir = process.env.KASSA_USER_DATA || app.getPath("userData");
  if (process.env.KASSA_USER_DATA) app.setPath("userData", dir);
  cfgFile = join(dir, "config.json");
  cfg = loadConfig(cfgFile);
  if (process.env.KASSA_SERVER_URL) cfg.serverUrl = process.env.KASSA_SERVER_URL;
  journal = new Journal(join(dir, "queue-journal.json"));
  hw = createHardware(dir, { fiscal: cfg.fiscal });
  registerIpc();
  session.fromPartition(PARTITION).setPermissionRequestHandler((_wc, _p, cb) => cb(false));
  if (!cfg.exitPin) {
    if (smoke) { cfg.exitPin = hashPin("0000"); }
    else { openPanel("setup"); return; }
  }
  applyAutostart();
  await start().catch((e) => dialog.showErrorBox("Хлебно Касса", String(e)));
});
