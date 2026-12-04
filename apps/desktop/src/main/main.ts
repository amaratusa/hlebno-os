import { app, BrowserWindow, ipcMain, safeStorage, screen, session, dialog, type WebContents, type WebFrameMain } from "electron";
import { hostname } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { Journal } from "./journal";
import { KeyStore } from "./keystore";
import { checkKey, checkServer, exchangeCode, type Fetch } from "./server";
import { checkPin, hashPin, loadConfig, normalizeServerUrl, publicConfig, saveConfig, validatePin, type KassaConfig } from "./config";
import { queueCounts, statusText } from "./sync";
import { createHardware, describe } from "./hardware";
import { isCashierPage, isJournalKey, isPackagedPanel, mayUseCashierBridge } from "../shared/ipc-policy";
import type { QueueStatus } from "../shared/hardware";

const PARTITION = "persist:kassa";
/** Отдельного health-эндпоинта нет: 401/403 без входа тоже значит «сервер и база отвечают», 5xx — нет. */
const HEALTH = "/api/v1/pos/bootstrap";
const smoke = process.env.KASSA_SMOKE === "1";

if (!app.requestSingleInstanceLock()) { app.quit(); process.exit(0); }

let cfgFile = "";
let cfg: KassaConfig;
let journal: Journal;
let keys: KeyStore;
let hw: ReturnType<typeof createHardware>;
let main: BrowserWindow | null = null;
let customer: BrowserWindow | null = null;
let panel: BrowserWindow | null = null;
let quitting = false;
let online = true;
let failedExitPins = 0;
let keyTick = 0;
let failedPair = 0;
let lockedPair = 0;
let lockedUntil = 0;

const origin = () => normalizeServerUrl(cfg.serverUrl);

/** Запросы программы к серверу идут через сессию кассы, в которой лежит cookie ключа кассы. */
const kassaFetch: Fetch = (url, init) => session.fromPartition(PARTITION).fetch(url, { ...init, cache: "no-store", signal: AbortSignal.timeout(8000) });
const bareFetch: Fetch = (url, init) => session.fromPartition(PARTITION).fetch(url, { ...init, cache: "no-store", credentials: "omit", signal: AbortSignal.timeout(8000) });

/** Кладём ключ кассы в cookie `hos_terminal` сессии программы (как у браузерной кассы). */
async function applyKeyCookie(key: string | null) {
  const ses = session.fromPartition(PARTITION);
  const url = origin();
  if (!key) { await ses.cookies.remove(url, "hos_terminal").catch(() => undefined); return; }
  await ses.cookies.set({ url, name: "hos_terminal", value: key, httpOnly: true, secure: url.startsWith("https:"), sameSite: "lax", expirationDate: Math.floor(Date.now() / 1000) + 400 * 86400 });
}

const panelFile = join(__dirname, "../panel/panel.html");
const panelUrl = pathToFileURL(panelFile).href;
const pairPage = (mode: "pair" | "offline") => ({ file: panelFile, query: { mode } });
async function showPairing() {
  if (main && !main.isDestroyed()) await main.loadFile(pairPage("pair").file, { query: { mode: "pair" } });
  pushStatus();
}

function status(): QueueStatus { return { online, ...queueCounts(journal) }; }
function pushStatus() {
  const s = status();
  if (main && !main.isDestroyed()) {
    const url = main.webContents.getURL();
    if (isCashierPage(url, origin())) main.webContents.send("kassa:status", s);
    if (isCashierPage(url, origin()) || isPackagedPanel(url, panelUrl)) {
      main.webContents.send("kassa:status-text", { text: statusText(s), online: s.online });
    }
  }
  if (panel && !panel.isDestroyed() && isPackagedPanel(panel.webContents.getURL(), panelUrl)) {
    panel.webContents.send("kassa:status-text", { text: online ? null : "Связи с сервером нет", online });
  }
}

/** Связь проверяем сами: navigator.onLine врёт, когда сеть есть, а сервер недоступен. */
async function probe(): Promise<boolean> {
  try {
    const r = await session.fromPartition(PARTITION).fetch(`${origin()}${HEALTH}`, { method: "GET", cache: "no-store", signal: AbortSignal.timeout(5000) });
    return r.status < 500;
  } catch { return false; }
}

type IpcSource = { sender: WebContents; senderFrame?: WebFrameMain | null };
function isTopFrame(event: IpcSource) {
  return !!event.senderFrame && event.senderFrame === event.sender.mainFrame;
}
function cashierSender(event: IpcSource) {
  return mayUseCashierBridge({
    cashierWindow: main?.webContents === event.sender,
    topFrame: isTopFrame(event),
    url: event.senderFrame?.url ?? "",
    origin: origin(),
  });
}

function lockDown(w: BrowserWindow, allowOrigin: () => string) {
  const wc = w.webContents;
  wc.setWindowOpenHandler(() => ({ action: "deny" }));
  const allowNavigation = (target: string) => {
    try { return new URL(target).origin === allowOrigin(); } catch { return false; }
  };
  wc.on("will-navigate", (event, url) => { if (!allowNavigation(url)) event.preventDefault(); });
  wc.on("will-redirect", (event, url) => { if (!allowNavigation(url)) event.preventDefault(); });
  wc.on("before-input-event", (e, i) => {
    const k = i.key.toLowerCase();
    if (i.type !== "keyDown") return;
    if (k === "f11" || k === "f12" || (i.control && (k === "w" || k === "r" && i.shift)) || (i.control && i.shift && k === "i") || (i.alt && k === "f4")) e.preventDefault();
    // Ctrl+Shift+Alt+Q — окно выхода (нужен PIN выхода).
    if (i.control && i.shift && i.alt && k === "q") { e.preventDefault(); openPanel("menu"); }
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
  const key = keys.load();
  if (!key) { await showPairing(); return; }
  await applyKeyCookie(key);
  if (online && (await checkKey(kassaFetch, origin())) === "revoked") {
    // Кассу отключили в кабинете: стираем ключ и возвращаемся к вводу кода.
    keys.clear(); await applyKeyCookie(null); await showPairing(); return;
  }
  try {
    await main.loadURL(`${origin()}/pos`);
    // Сервер не отвечает, но оболочка кассы открылась из кэша (service worker) — работаем офлайн.
  } catch {
    await main.loadFile(pairPage("offline").file, { query: { mode: "offline" } });
  }
  pushStatus();
}

function openCustomerDisplay() {
  if (!cfg.customerDisplay) return;
  const displays = screen.getAllDisplays();
  const primary = screen.getPrimaryDisplay();
  const second = displays.find((d) => d.id !== primary.id);
  if (!second && !smoke) return; // второго монитора нет — экран покупателя можно открыть из меню кассы
  customer = kioskWindow(second ?? primary);
  if (!second) { customer.setKiosk(false); customer.setFullScreen(false); customer.setSize(480, 320); customer.setPosition(40, 40); }
  void customer.loadURL(`${origin()}/pos/display`).catch(() => customer?.loadFile(join(__dirname, "../panel/display-offline.html")));
}

function openPanel(mode: "setup" | "menu") {
  if (panel && !panel.isDestroyed()) { panel.focus(); return; }
  panel = new BrowserWindow({
    parent: mode === "setup" ? undefined : main ?? undefined, modal: mode !== "setup" && !!main,
    width: 520, height: 520, resizable: false, minimizable: false, frame: true, autoHideMenuBar: true, alwaysOnTop: true, title: "Хлебно Касса",
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, devTools: false, preload: join(__dirname, "../preload/panel.js") },
  });
  panel.removeMenu();
  panel.on("closed", () => { panel = null; if (mode === "setup" && !cfg.exitPin && !quitting) app.quit(); });
  panel.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  panel.webContents.on("will-navigate", (event) => event.preventDefault());
  panel.webContents.on("will-redirect", (event) => event.preventDefault());
  void panel.loadFile(panelFile, { query: { mode } });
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
  const local = (e: IpcSource) => (panel?.webContents === e.sender || main?.webContents === e.sender)
    && isTopFrame(e) && isPackagedPanel(e.senderFrame?.url ?? "", panelUrl);
  const deny = { error: "Запрещено" };
  ipcMain.handle("panel:state", (e) => (local(e) ? { ...publicConfig(cfg), paired: !!keys.load(), keyEncrypted: keys.encrypted() } : null));
  ipcMain.handle("panel:setup", async (e, d: { serverUrl: string; pin: string; autostart?: boolean; customerDisplay?: boolean }) => {
    if (!local(e)) return deny;
    if (cfg.exitPin) return { error: "Касса уже настроена" };
    let url: string;
    try { validatePin(d.pin); url = normalizeServerUrl(d.serverUrl); } catch (x) { return { error: (x as Error).message }; }
    const chk = await checkServer(bareFetch, url);
    if (!chk.ok) return { error: chk.error };
    cfg = { ...cfg, serverUrl: url, exitPin: hashPin(d.pin), autostart: d.autostart ?? cfg.autostart, customerDisplay: d.customerDisplay ?? cfg.customerDisplay };
    saveConfig(cfgFile, cfg); applyAutostart();
    panel?.destroy(); panel = null; void start();
    return { ok: true };
  });
  // Ввод 6-значного кода из кабинета (Настройки → Кассы → «Добавить кассу»): код меняется на ключ кассы.
  ipcMain.handle("panel:pair", async (e, code: string) => {
    if (!local(e)) return deny;
    const wait = Date.now() < lockedPair ? Math.ceil((lockedPair - Date.now()) / 1000) : 0;
    if (wait) return { error: `Слишком много попыток. Подождите ${wait} с` };
    const r = await exchangeCode(bareFetch, origin(), String(code), hostname());
    if (!r.ok) {
      if (!r.network && ++failedPair >= 5) { failedPair = 0; lockedPair = Date.now() + 60_000; }
      return { error: r.error };
    }
    failedPair = 0;
    keys.save(r.key);
    await loadPos();
    return { ok: true, terminal: r.terminalName, outlet: r.outletName };
  });
  // Исправить адрес сервера (например, опечатку) — нужен PIN выхода.
  ipcMain.handle("panel:changeUrl", async (e, d: { serverUrl: string; pin: string }) => {
    if (!local(e)) return deny;
    const bad = pinGate(d.pin); if (bad) return { error: bad };
    let url: string;
    try { url = normalizeServerUrl(d.serverUrl); } catch (x) { return { error: (x as Error).message }; }
    const chk = await checkServer(bareFetch, url);
    if (!chk.ok) return { error: chk.error };
    if (url !== cfg.serverUrl) { keys.clear(); await applyKeyCookie(null); } // ключ выдан другим сервером
    cfg = { ...cfg, serverUrl: url }; saveConfig(cfgFile, cfg);
    quitting = true; app.relaunch(); app.exit(0);
    return { ok: true };
  });
  ipcMain.handle("panel:save", async (e, d: { pin: string; serverUrl?: string; autostart?: boolean; customerDisplay?: boolean }) => {
    if (!local(e)) return deny;
    const bad = pinGate(d.pin); if (bad) return { error: bad };
    let url = cfg.serverUrl;
    try { if (d.serverUrl) url = normalizeServerUrl(d.serverUrl); } catch (x) { return { error: (x as Error).message }; }
    if (url !== cfg.serverUrl) {
      const chk = await checkServer(bareFetch, url);
      if (!chk.ok) return { error: chk.error };
      keys.clear(); await applyKeyCookie(null);
    }
    cfg = { ...cfg, serverUrl: url, autostart: d.autostart ?? cfg.autostart, customerDisplay: d.customerDisplay ?? cfg.customerDisplay };
    saveConfig(cfgFile, cfg); applyAutostart();
    panel?.destroy(); panel = null;
    quitting = true; app.relaunch(); app.exit(0);
    return { ok: true };
  });
  // «Привязать заново»: стираем ключ этого компьютера и просим новый код. Старая касса в кабинете остаётся — её можно там отключить.
  ipcMain.handle("panel:repair", async (e, pin: string) => {
    if (!local(e)) return deny;
    const bad = pinGate(pin); if (bad) return { error: bad };
    keys.clear(); await applyKeyCookie(null);
    panel?.destroy(); panel = null;
    await showPairing();
    return { ok: true };
  });
  ipcMain.handle("panel:exit", (e, pin: string) => {
    if (!local(e)) return deny;
    const bad = pinGate(pin); if (bad) return { error: bad };
    quitting = true; app.quit();
    return { ok: true };
  });
  ipcMain.handle("panel:retry", async (e) => { if (!local(e)) return; if (await probe()) { online = true; await loadPos(); } });
  ipcMain.handle("panel:cancel", (e) => { if (!local(e)) return; panel?.destroy(); panel = null; });
  ipcMain.handle("kassa:status-request", (event) => { if (cashierSender(event)) pushStatus(); });

  // Мост кассы: только со страницы адреса сервера из настроек.
  const guard = (e: IpcSource) => { if (!cashierSender(e)) throw new Error("Запрещено"); };
  ipcMain.on("kassa:journal:get", (e, k: string) => { e.returnValue = cashierSender(e) && isJournalKey(k) ? journal.getItem(k) : null; });
  const journalWrite = (event: Electron.IpcMainEvent, key: unknown, action: () => void) => {
    event.returnValue = false;
    if (!cashierSender(event) || !isJournalKey(key)) return;
    try { action(); } catch { return; }
    event.returnValue = true;
    pushStatus();
  };
  ipcMain.on("kassa:journal:set", (e, k: string, v: string) => journalWrite(e, k, () => journal.setItem(k, String(v))));
  ipcMain.on("kassa:journal:remove", (e, k: string) => journalWrite(e, k, () => journal.removeItem(k)));
  ipcMain.handle("kassa:hw:list", (e) => { guard(e); return describe(hw); });
  ipcMain.handle("kassa:hw:fiscal", (e, t) => { guard(e); return hw.fiscal.execute(t); });
  ipcMain.handle("kassa:hw:print", (e, d) => { guard(e); return hw.printer.print(d); });
  ipcMain.handle("kassa:hw:drawer", (e) => { guard(e); return hw.drawer.open(); });
  ipcMain.handle("kassa:hw:scales", (e) => { guard(e); return hw.scales.read(); });
}

async function start() {
  main = kioskWindow(screen.getPrimaryDisplay(), join(__dirname, "../preload/pos.js"));
  hw.scanner.onScan((code) => {
    if (main && !main.isDestroyed() && isCashierPage(main.webContents.getURL(), origin())) main.webContents.send("kassa:scan", code);
  });
  await loadPos();
  openCustomerDisplay();
  if (smoke) void smokeReport();
  setInterval(async () => {
    const was = online; online = await probe(); pushStatus();
    if (online && !was) { void loadPos(); return; }
    if (online && keys.load() && ++keyTick % 3 === 0 && (await checkKey(kassaFetch, origin())) === "revoked") {
      keys.clear(); await applyKeyCookie(null); await showPairing();
    }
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
  const journalCrypter = {
    available: () => safeStorage.isEncryptionAvailable()
      && (process.platform !== "linux" || !["basic_text", "unknown"].includes(safeStorage.getSelectedStorageBackend())),
    encrypt: (value: string) => safeStorage.encryptString(value),
    decrypt: (value: Buffer) => safeStorage.decryptString(value),
  };
  try {
    journal = new Journal(join(dir, "queue-journal.json"), journalCrypter);
  } catch (error) {
    dialog.showErrorBox("Хлебно Касса", error instanceof Error ? error.message : "Не удалось открыть журнал офлайн-чеков");
    app.quit();
    return;
  }
  hw = createHardware(dir, { fiscal: cfg.fiscal });
  keys = new KeyStore(join(dir, "terminal-key.json"), { available: () => safeStorage.isEncryptionAvailable(), encrypt: (x) => safeStorage.encryptString(x), decrypt: (b) => safeStorage.decryptString(b) });
  registerIpc();
  session.fromPartition(PARTITION).setPermissionRequestHandler((_wc, _p, cb) => cb(false));
  if (!cfg.exitPin) {
    if (smoke) { cfg.exitPin = hashPin("0000"); }
    else { openPanel("setup"); return; }
  }
  applyAutostart();
  await start().catch((e) => dialog.showErrorBox("Хлебно Касса", String(e)));
});
