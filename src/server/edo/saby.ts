import { sabyCheck, sabyConfigured } from "../integrations/others";
import { EdoAdapterError, type EdoAdapter } from "./adapter";

const NOT_READY = "Обмен документами через СБИС (Saby) ещё не реализован: подключена только проверка авторизации приложения.";
const fail = async (): Promise<never> => { throw new EdoAdapterError(NOT_READY, "not_implemented"); };

/**
 * ЗАГЛУШКА адаптера СБИС (Saby). Проверка авторизации переиспользует существующий адаптер интеграции (`integrations/others.ts`).
 *
 * TODO, когда появятся реквизиты оператора:
 *  1. Авторизация через OAuth-приложение Saby (SABY_CLIENT_ID, SABY_APP_SECRET, SABY_SECRET_KEY — те же переменные, что в «Интеграциях»).
 *  2. listIncoming / downloadXml → входящие документы организации в формате ФНС (документация: https://saby.ru/help/integration/api).
 *  3. accept / reject / requestClarification → действия над документом (подпись КЭП на стороне клиента или облачная).
 *  4. Роуминг с Диадоком входит в тариф «Обмен с контрагентами» — проверить условия при подключении.
 */
export const sabyAdapter: EdoAdapter = {
  id: "SABY",
  title: "СБИС (Saby)",
  emulated: false,
  async status() {
    if (!sabyConfigured()) return { state: "NOT_CONFIGURED", message: "Ключи Saby не заданы (SABY_CLIENT_ID, SABY_APP_SECRET, SABY_SECRET_KEY). Обмен документами всё равно не реализован." };
    try {
      await sabyCheck();
      return { state: "NOT_IMPLEMENTED", message: `Авторизация Saby проходит. ${NOT_READY}` };
    } catch (e) {
      return { state: "ERROR", message: `Saby: ${e instanceof Error ? e.message : String(e)}` };
    }
  },
  listIncoming: fail,
  downloadXml: fail,
  accept: fail,
  reject: fail,
  requestClarification: fail,
  getStatus: fail,
};
