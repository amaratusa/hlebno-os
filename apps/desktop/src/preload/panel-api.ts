import { ipcRenderer } from "electron";

/** Одинаковый набор вызовов для окна меню и для страниц-заглушек в окне кассы (file://). */
export const panelApi = {
  state: () => ipcRenderer.invoke("panel:state"),
  setup: (d: { serverUrl: string; pin: string; autostart?: boolean; customerDisplay?: boolean }) => ipcRenderer.invoke("panel:setup", d),
  pair: (code: string) => ipcRenderer.invoke("panel:pair", code),
  changeUrl: (d: { serverUrl: string; pin: string }) => ipcRenderer.invoke("panel:changeUrl", d),
  save: (d: { pin: string; serverUrl?: string; autostart?: boolean; customerDisplay?: boolean }) => ipcRenderer.invoke("panel:save", d),
  repair: (pin: string) => ipcRenderer.invoke("panel:repair", pin),
  exit: (pin: string) => ipcRenderer.invoke("panel:exit", pin),
  retry: () => ipcRenderer.invoke("panel:retry"),
  cancel: () => ipcRenderer.invoke("panel:cancel"),
  onStatus: (cb: (t: string | null) => void) => { ipcRenderer.on("kassa:status-text", (_e, t: { text: string | null }) => cb(t.text)); },
};
