import { db } from "../db";
import type { EdoAdapter, EdoOperatorId } from "./adapter";
import { diadocAdapter } from "./diadoc";
import { emulatorAdapter } from "./emulator";
import { sabyAdapter } from "./saby";

export const EDO_ADAPTERS: Record<EdoOperatorId, EdoAdapter> = { EMULATOR: emulatorAdapter, DIADOC: diadocAdapter, SABY: sabyAdapter };

/** Операторы, которые можно выбрать сейчас. Остальные в интерфейсе помечены «скоро». */
export const SELECTABLE_OPERATORS: EdoOperatorId[] = ["EMULATOR"];

export async function currentOperatorId(): Promise<EdoOperatorId> {
  const s = await db.appSetting.findUnique({ where: { key: "edo.operator" } });
  const v = s?.value;
  return v === "DIADOC" || v === "SABY" || v === "EMULATOR" ? v : "EMULATOR";
}

export async function currentAdapter(): Promise<EdoAdapter> {
  return EDO_ADAPTERS[await currentOperatorId()];
}
