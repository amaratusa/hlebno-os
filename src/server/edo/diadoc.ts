import { EdoAdapterError, type EdoAdapter } from "./adapter";

const NOT_READY = "Адаптер Диадок ещё не реализован: нужны зарегистрированная организация, КЭП и ключ API оператора.";
const fail = async (): Promise<never> => { throw new EdoAdapterError(NOT_READY, "not_implemented"); };

/**
 * ЗАГЛУШКА адаптера Диадок (СКБ Контур). Ничего не отправляет и не принимает.
 *
 * TODO, когда появятся реквизиты оператора:
 *  1. Авторизация OAuth: client_id и client_secret из Кабинета интегратора, access_token в `Authorization: Bearer …`
 *     (https://developer.kontur.ru/doc/diadoc-api/howtostart/integration.html). Секреты — только в переменных окружения сервера.
 *  2. listIncoming → список входящих документов ящика организации; downloadXml → содержимое титула продавца (УПД 5.03).
 *  3. accept / reject / requestClarification → подписание титула покупателя КЭП (Подписание: developer.kontur.ru/docs/diadoc-api/api-catalog/signing.html)
 *     либо отказ с причиной / запрос уточнения. Подпись создаёт не API, а КЭП на стороне клиента или облачная подпись (DssSign).
 *  4. Роуминг с СБИС и другими операторами обеспечивает сам Диадок: отдельной настройки в ХЛЕБНО OS не требуется.
 */
export const diadocAdapter: EdoAdapter = {
  id: "DIADOC",
  title: "Диадок",
  emulated: false,
  async status() { return { state: "NOT_IMPLEMENTED", message: NOT_READY }; },
  listIncoming: fail,
  downloadXml: fail,
  accept: fail,
  reject: fail,
  requestClarification: fail,
  getStatus: fail,
};
