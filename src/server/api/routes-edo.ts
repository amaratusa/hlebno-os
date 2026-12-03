import { defineRoute as r, type RouteDef } from "./router";
import * as S from "@/lib/schemas-edo";
import * as edo from "../services/edo";
import { assertPerm } from "../auth/context";

export const edoRoutes: RouteDef[] = [
  r({ method: "GET", path: "/edo/overview", tag: "EDO", summary: "ЭДО: выбранный оператор и его состояние (эмулятор помечен)", handler: ({ ctx }) => edo.edoOverview(ctx) }),
  r({ method: "GET", path: "/edo/documents", tag: "EDO", summary: "ЭДО: входящие документы (УПД) с учётом юрлица и точки", handler: ({ ctx }) => edo.listEdoDocuments(ctx) }),
  r({ method: "POST", path: "/edo/sync", tag: "EDO", summary: "ЭДО: получить новые входящие документы у оператора", handler: ({ ctx }) => edo.syncEdo(ctx) }),
  r({ method: "POST", path: "/edo/documents/upload", tag: "EDO", summary: "ЭДО: загрузить XML-файл УПД (ФНС 5.03) вручную (multipart: file)", multipart: true, created: true, handler: async ({ ctx, req }) => edo.uploadEdoFile(ctx, await req.formData()) }),
  r({ method: "GET", path: "/edo/documents/:id", tag: "EDO", summary: "ЭДО: документ, расхождения, подсказки по сопоставлению", handler: ({ ctx, params }) => edo.getEdoDocument(ctx, params.id) }),
  r({
    method: "GET", path: "/edo/documents/:id/xml", tag: "EDO", summary: "ЭДО: исходный XML документа",
    handler: async ({ ctx, params }) => {
      const { xml, fileName } = await edo.downloadEdoXml(ctx, params.id);
      return new Response(xml, { headers: { "Content-Type": "application/xml; charset=utf-8", "Content-Disposition": `attachment; filename="upd.xml"; filename*=UTF-8''${encodeURIComponent(fileName)}.xml`, "Cache-Control": "no-store" } });
    },
  }),
  r({ method: "PATCH", path: "/edo/documents/:id", tag: "EDO", summary: "ЭДО: привязать поставщика, заявку или точку", body: S.edoPatchSchema, handler: ({ ctx, params, body }) => edo.patchEdoDocument(ctx, params.id, body) }),
  r({ method: "POST", path: "/edo/documents/:id/lines/:lineId/map", tag: "EDO", summary: "ЭДО: сопоставить строку УПД с позицией склада (соответствие запоминается)", body: S.edoMapLineSchema, handler: ({ ctx, params, body }) => edo.mapEdoLine(ctx, params.id, params.lineId, body) }),
  r({ method: "POST", path: "/edo/documents/:id/receipt", tag: "EDO", summary: "ЭДО: создать приёмку на склад по УПД", body: S.edoReceiptSchema, handler: ({ ctx, params, body }) => edo.createReceiptFromEdo(ctx, params.id, body) }),
  r({ method: "POST", path: "/edo/documents/:id/sign", tag: "EDO", summary: "ЭДО: подписать документ (в эмуляторе — имитация, КЭП не используется)", body: S.edoSignSchema, handler: ({ ctx, params, body }) => edo.signEdoDocument(ctx, params.id, body) }),
  r({ method: "POST", path: "/edo/documents/:id/reject", tag: "EDO", summary: "ЭДО: отклонить документ с причиной", body: S.edoReasonSchema, handler: ({ ctx, params, body }) => edo.rejectEdoDocument(ctx, params.id, body) }),
  r({ method: "POST", path: "/edo/documents/:id/clarify", tag: "EDO", summary: "ЭДО: запросить уточнение у поставщика", body: S.edoReasonSchema, handler: ({ ctx, params, body }) => edo.clarifyEdoDocument(ctx, params.id, body) }),
  r({ method: "GET", path: "/edo/settings", tag: "EDO", summary: "ЭДО: настройки и состояние адаптеров", handler: ({ ctx }) => { assertPerm(ctx, "integrations.manage"); return edo.getEdoSettings(ctx); } }),
  r({ method: "PATCH", path: "/edo/settings", tag: "EDO", summary: "ЭДО: выбрать оператора, учёт НДС в стоимости", body: S.edoSettingsSchema, handler: ({ ctx, body }) => edo.updateEdoSettings(ctx, body) }),
  r({ method: "POST", path: "/edo/emulator/incoming", tag: "EDO", summary: "ЭДО (эмулятор): имитировать входящий УПД по заявке", created: true, body: S.edoIncomingSchema, handler: ({ ctx, body }) => edo.emulatorIncoming(ctx, body) }),
];
