import { db } from "../db";
import { EdoAdapterError, type EdoActionResult, type EdoAdapter, type EdoRemoteDoc, type EdoRemoteStatus } from "./adapter";

const asStatus = (s: string): EdoRemoteStatus => (["NEW", "ACCEPTED", "REJECTED", "NEEDS_CLARIFICATION"].includes(s) ? (s as EdoRemoteStatus) : "NEW");

/**
 * «Эмулятор ЭДО»: роль оператора играет таблица EdoEmulatorDoc в нашей базе. Это не настоящий обмен:
 * документы кладёт сид или кнопка «Имитировать входящий УПД», «подпись» — просто смена статуса, без КЭП и без отправки поставщику.
 */
export const emulatorAdapter: EdoAdapter = {
  id: "EMULATOR",
  title: "Эмулятор ЭДО",
  emulated: true,
  async status() {
    const n = await db.edoEmulatorDoc.count();
    return { state: "READY", message: `Эмулятор работает внутри ХЛЕБНО OS. Документов в «ящике»: ${n}. Реальный обмен не выполняется, подписи юридической силы не имеют.` };
  },
  async listIncoming(opts) {
    const rows = await db.edoEmulatorDoc.findMany({ where: opts?.since ? { receivedAt: { gt: opts.since } } : {}, orderBy: { receivedAt: "asc" } });
    return rows.map((r): EdoRemoteDoc => ({ externalId: r.externalId, receivedAt: r.receivedAt, status: asStatus(r.status) }));
  },
  async downloadXml(externalId) {
    const r = await db.edoEmulatorDoc.findUnique({ where: { externalId } });
    if (!r) throw new EdoAdapterError("Документ не найден в эмуляторе", "not_found");
    return r.xml;
  },
  async accept(externalId) {
    return decide(externalId, "ACCEPTED", null);
  },
  async reject(externalId, reason) {
    return decide(externalId, "REJECTED", reason);
  },
  async requestClarification(externalId, reason) {
    return decide(externalId, "NEEDS_CLARIFICATION", reason);
  },
  async getStatus(externalId) {
    const r = await db.edoEmulatorDoc.findUnique({ where: { externalId } });
    if (!r) throw new EdoAdapterError("Документ не найден в эмуляторе", "not_found");
    return asStatus(r.status);
  },
};

async function decide(externalId: string, status: EdoRemoteStatus, note: string | null): Promise<EdoActionResult> {
  const at = new Date();
  const upd = await db.edoEmulatorDoc.updateMany({ where: { externalId, status: { in: ["NEW", "NEEDS_CLARIFICATION"] } }, data: { status, note, decidedAt: at } });
  if (upd.count === 0) {
    const r = await db.edoEmulatorDoc.findUnique({ where: { externalId } });
    if (!r) throw new EdoAdapterError("Документ не найден в эмуляторе", "not_found");
    throw new EdoAdapterError("Документ уже обработан в эмуляторе", "bad_state");
  }
  return { status, at, emulated: true };
}
