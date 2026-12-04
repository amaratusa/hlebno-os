import { contextBridge, ipcRenderer } from "electron";
import { isCashierPage } from "../shared/ipc-policy";
import { panelApi } from "./panel-api";
import type { KassaBridge, QueueStatus } from "../shared/hardware";

/**
 * Мост для страницы кассы. Подключается только если страница открыта на адресе сервера из настроек
 * (главный процесс дополнительно проверяет отправителя каждого вызова).
 */
const origin = (process.argv.find((a) => a.startsWith("--kassa-origin=")) ?? "").slice("--kassa-origin=".length);
if (process.isMainFrame && origin && isCashierPage(location.href, origin)) {
  const bridge: KassaBridge = {
    version: process.argv.find((a) => a.startsWith("--kassa-version="))?.slice(16) ?? "0",
    queueStorage: {
      getItem: (k) => ipcRenderer.sendSync("kassa:journal:get", k) as string | null,
      setItem: (k, v) => { if (ipcRenderer.sendSync("kassa:journal:set", k, v) !== true) throw new Error("Не удалось сохранить очередь офлайн-чеков"); },
      removeItem: (k) => { if (ipcRenderer.sendSync("kassa:journal:remove", k) !== true) throw new Error("Не удалось обновить очередь офлайн-чеков"); },
    },
    hardware: {
      list: () => ipcRenderer.invoke("kassa:hw:list"),
      fiscal: (task) => ipcRenderer.invoke("kassa:hw:fiscal", task),
      print: (doc) => ipcRenderer.invoke("kassa:hw:print", doc),
      openDrawer: () => ipcRenderer.invoke("kassa:hw:drawer"),
      readScales: () => ipcRenderer.invoke("kassa:hw:scales"),
      onScan(cb) {
        const h = (_: unknown, c: string) => cb(c);
        ipcRenderer.on("kassa:scan", h);
        return () => ipcRenderer.removeListener("kassa:scan", h);
      },
    },
    onStatus(cb) {
      const h = (_: unknown, s: QueueStatus) => cb(s);
      ipcRenderer.on("kassa:status", h);
      return () => ipcRenderer.removeListener("kassa:status", h);
    },
  };
  contextBridge.exposeInMainWorld("hlebnoKassa", bridge);

  // Плашка состояния связи: «Офлайн, N чеков в очереди».
  const mount = () => {
    const el = document.createElement("div");
    el.setAttribute("data-kassa-status", "");
    el.style.cssText = "position:fixed;left:8px;bottom:8px;z-index:2147483647;padding:6px 12px;border-radius:10px;font:600 13px system-ui,sans-serif;color:#fff;display:none;pointer-events:none;box-shadow:0 2px 8px rgba(0,0,0,.3)";
    document.documentElement.appendChild(el);
    ipcRenderer.on("kassa:status-text", (_e, t: { text: string | null; online: boolean }) => {
      el.style.display = t.text ? "block" : "none";
      el.style.background = t.online ? "#b45309" : "#b91c1c";
      el.textContent = t.text ?? "";
    });
    void ipcRenderer.invoke("kassa:status-request");
  };
  if (document.readyState === "loading") addEventListener("DOMContentLoaded", mount); else mount();
}

// Страницы программы (file://): «Нет связи», ввод кода привязки.
if (process.isMainFrame && location.protocol === "file:" && location.pathname.endsWith("/panel/panel.html")) contextBridge.exposeInMainWorld("panel", panelApi);
