import { contextBridge, ipcRenderer } from "electron";

contextBridge.exposeInMainWorld("panel", {
  state: () => ipcRenderer.invoke("panel:state"),
  setup: (d: { serverUrl: string; pin: string }) => ipcRenderer.invoke("panel:setup", d),
  save: (d: { pin: string; serverUrl?: string; autostart?: boolean; customerDisplay?: boolean }) => ipcRenderer.invoke("panel:save", d),
  exit: (pin: string) => ipcRenderer.invoke("panel:exit", pin),
  retry: () => ipcRenderer.invoke("panel:retry"),
  cancel: () => ipcRenderer.invoke("panel:cancel"),
  onStatus: (cb: (t: string | null) => void) => ipcRenderer.on("kassa:status-text", (_e, t: { text: string | null }) => cb(t.text)),
});
