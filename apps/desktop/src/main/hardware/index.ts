import type { HardwareKind, HardwareSet, DeviceInfo } from "../../shared/hardware";
import { AtolDriverStub } from "./atol-stub";
import { EmulatedDrawer, EmulatedFiscal, EmulatedPrinter, EmulatedScales, EmulatedScanner } from "./emulators";

export interface HardwareConfig { fiscal: "emulator" | "atol" }

export function createHardware(userData: string, cfg: HardwareConfig = { fiscal: "emulator" }): HardwareSet {
  return {
    fiscal: cfg.fiscal === "atol" ? new AtolDriverStub() : new EmulatedFiscal(),
    printer: new EmulatedPrinter(`${userData}/emulated-printer`),
    drawer: new EmulatedDrawer(),
    scales: new EmulatedScales(),
    scanner: new EmulatedScanner(),
  };
}

export function describe(h: HardwareSet): Record<HardwareKind, DeviceInfo> {
  const f = (d: DeviceInfo): DeviceInfo => ({ id: d.id, title: d.title, emulated: d.emulated });
  return { fiscal: f(h.fiscal), printer: f(h.printer), drawer: f(h.drawer), scales: f(h.scales), scanner: f(h.scanner) };
}
