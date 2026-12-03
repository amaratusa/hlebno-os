import { contextBridge } from "electron";
import { panelApi } from "./panel-api";

contextBridge.exposeInMainWorld("panel", panelApi);
