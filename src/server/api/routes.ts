import { z } from "zod";
import { defineRoute as r, type RouteDef } from "./router";
import * as S from "@/lib/schemas";
import * as auth from "../services/auth";
import * as users from "../services/users";
import * as org from "../services/org";
import * as opening from "../services/opening";
import * as fin from "../services/finance";
import * as posFin from "../services/pos-finance";
import * as O from "@/lib/schemas-ops";
import * as inv from "../services/investments";
import * as sup from "../services/suppliers";
import * as att from "../services/attachments";
import * as misc from "../services/misc";
import { importStatement } from "../services/import";
import { audit } from "../audit";
import { buildExport, type ExportKind } from "../services/exports";
import { fileResponse, toPdf, toXlsx } from "../export";
import { clientIp, cookieOptions, readCookie, SESSION_COOKIE, SESSION_TTL_MS } from "../auth/context";
import { readTerminal } from "../services/terminal";
import { TERMINAL_COOKIE } from "@/lib/pos/terminal";
import { AppError, badRequest } from "../errors";
import { opsRoutes } from "./routes-ops";
import { messengerRoutes } from "./routes-messenger";
import { posRoutes } from "./routes-pos";
import { paymentRoutes } from "./routes-payments";
import { terminalRoutes } from "./routes-terminal";
import { earningsRoutes } from "./routes-earnings";
import { edoRoutes } from "./routes-edo";
import { coachRoutes } from "./routes-coach";
import * as recovery from "../services/recovery";
import { hitShared, LIMITS } from "../rate-limit";
import { notifyPurchaseApprovers, pairTelegram, unlinkTelegram } from "../telegram/service";
import { PAIR_CODE } from "../telegram/config";

const ok = { ok: true };

export const routes: RouteDef[] = [
  // ── Аутентификация ──
  r({
    method: "POST", path: "/auth/login", tag: "Auth", summary: "Вход по email и паролю", auth: false, limit: "login", body: S.loginSchema,
    handler: async ({ req, body }) => {
      const wait = await hitShared(`loginEmail:${body.email}`, LIMITS.loginEmail);
      if (wait !== null) throw badRequest(`Слишком много попыток входа для этого адреса. Повторите через ${Math.ceil(wait / 60)} мин`);
      const terminal = await readTerminal(readCookie(req.headers.get("cookie"), TERMINAL_COOKIE));
      const res = await auth.login(body.email, body.password, { ip: clientIp(req), userAgent: req.headers.get("user-agent"), terminalId: terminal?.id ?? null, previousSessionToken: readCookie(req.headers.get("cookie"), SESSION_COOKIE) });
      return new Response(JSON.stringify({ twoFactorRequired: res.twoFactorRequired, twoFactorSetupRequired: res.twoFactorSetupRequired }), {
        headers: { "Content-Type": "application/json", "Set-Cookie": `${SESSION_COOKIE}=${res.token}; ${cookieOptions(SESSION_TTL_MS / 1000)}` },
      });
    },
  }),
  r({ method: "POST", path: "/auth/forgot", tag: "Auth", summary: "Восстановление пароля по email", auth: false, limit: "forgot", body: O.forgotSchema, handler: ({ req, body }) => recovery.forgotPassword(body.email, clientIp(req)) }),
  r({ method: "POST", path: "/auth/reset", tag: "Auth", summary: "Установить новый пароль по ссылке", auth: false, limit: "reset", body: O.resetPasswordSchema, handler: ({ req, body }) => recovery.resetPassword(body.token, body.newPassword, clientIp(req)) }),
  r({ method: "POST", path: "/auth/2fa/backup", tag: "Auth", summary: "Вход по резервному коду", allowPending2fa: true, limit: "twoFactor", body: O.backupCodeLoginSchema, handler: ({ ctx, body }) => recovery.verifyBackupCode(ctx, body.code) }),
  r({ method: "POST", path: "/auth/2fa/backup-codes", tag: "Auth", summary: "Создать резервные коды 2FA", body: z.object({ password: z.string().min(1).max(200) }), handler: ({ ctx, body }) => recovery.generateBackupCodes(ctx, body.password) }),
  r({ method: "GET", path: "/auth/2fa/backup-codes", tag: "Auth", summary: "Сколько резервных кодов осталось", handler: ({ ctx }) => recovery.backupCodesLeft(ctx) }),
  r({ method: "POST", path: "/users/:id/reset-link", tag: "Users", summary: "Ссылка на сброс пароля (резервный путь без почты)", handler: ({ ctx, params }) => recovery.adminResetLink(ctx, params.id) }),
  r({ method: "POST", path: "/users/:id/reset-2fa", tag: "Users", summary: "Сбросить 2FA пользователя", handler: ({ ctx, params }) => recovery.adminReset2fa(ctx, params.id) }),
  r({ method: "POST", path: "/auth/2fa/verify", tag: "Auth", summary: "Второй фактор при входе", allowPending2fa: true, limit: "twoFactor", body: S.totpSchema, handler: ({ ctx, body }) => auth.verifySecondFactor(ctx, body.code) }),
  r({
    method: "POST", path: "/auth/logout", tag: "Auth", summary: "Выход", allowPending2fa: true,
    handler: async ({ ctx }) => {
      await auth.logout(ctx);
      return new Response(JSON.stringify(ok), { headers: { "Content-Type": "application/json", "Set-Cookie": `${SESSION_COOKIE}=; ${cookieOptions(0)}` } });
    },
  }),
  r({ method: "GET", path: "/auth/me", tag: "Auth", summary: "Текущий пользователь и права", handler: ({ ctx }) => auth.me(ctx) }),
  r({ method: "POST", path: "/auth/2fa/setup", tag: "Auth", summary: "Начать настройку 2FA (TOTP)", allowFactorSetup: true, limit: "twoFactor", body: z.object({ password: z.string().min(1).max(200) }), handler: ({ ctx, body }) => auth.setup2fa(ctx, body.password) }),
  r({ method: "POST", path: "/auth/2fa/enable", tag: "Auth", summary: "Включить 2FA", allowFactorSetup: true, limit: "twoFactor", body: S.totpSchema, handler: ({ ctx, body }) => auth.enable2fa(ctx, body.code) }),
  r({ method: "POST", path: "/auth/2fa/step-up", tag: "Auth", summary: "Подтвердить чувствительные действия", limit: "twoFactor", body: S.totpSchema, handler: ({ ctx, body }) => auth.stepUp(ctx, body.code) }),
  r({ method: "POST", path: "/auth/2fa/disable", tag: "Auth", summary: "Отключить 2FA", limit: "twoFactor", body: S.disable2faSchema, handler: ({ ctx, body }) => auth.disable2fa(ctx, body.password, body.code) }),
  r({ method: "POST", path: "/auth/password", tag: "Auth", summary: "Сменить пароль", body: S.passwordChangeSchema, handler: ({ ctx, body }) => auth.changePassword(ctx, body.currentPassword, body.newPassword) }),
  r({ method: "GET", path: "/auth/sessions", tag: "Auth", summary: "Активные сессии", handler: ({ ctx }) => auth.listSessions(ctx) }),
  r({ method: "DELETE", path: "/auth/sessions/:id", tag: "Auth", summary: "Завершить сессию", handler: ({ ctx, params }) => auth.revokeSession(ctx, params.id) }),
  r({ method: "PATCH", path: "/me/preferences", tag: "Auth", summary: "Состав виджетов главной", body: S.preferencesSchema, handler: ({ ctx, body }) => users.savePreferences(ctx, body.dashboardWidgets) }),

  r({ method: "POST", path: "/me/telegram", tag: "Telegram", summary: "Привязать Telegram", maxBodyBytes: 512, body: z.object({ code: z.string().regex(PAIR_CODE) }), handler: ({ ctx, body }) => pairTelegram(ctx, body.code) }),
  r({ method: "DELETE", path: "/me/telegram", tag: "Telegram", summary: "Отключить Telegram", handler: ({ ctx }) => unlinkTelegram(ctx) }),
  r({ method: "POST", path: "/purchase-orders/:id/telegram-review", tag: "Telegram", summary: "Уведомить согласующих о закупке", maxBodyBytes: 512, handler: ({ ctx, params }) => notifyPurchaseApprovers(ctx, params.id) }),

  // ── Пользователи ──
  r({ method: "GET", path: "/users", tag: "Users", summary: "Список пользователей", handler: ({ ctx }) => users.listUsers(ctx) }),
  r({ method: "GET", path: "/assignees", tag: "Users", summary: "Сотрудники для назначения ответственными", handler: ({ ctx }) => users.listAssignees(ctx) }),
  r({ method: "POST", path: "/users", tag: "Users", summary: "Создать пользователя", created: true, body: S.userCreateSchema, handler: ({ ctx, body }) => users.createUser(ctx, body) }),
  r({ method: "PATCH", path: "/users/:id", tag: "Users", summary: "Изменить пользователя, роль, разрешения", body: S.userUpdateSchema, handler: ({ ctx, params, body }) => users.updateUser(ctx, params.id, body) }),

  // ── Организация ──
  r({ method: "GET", path: "/legal-entities", tag: "Org", summary: "Юрлица", handler: ({ ctx }) => org.listLegalEntities(ctx) }),
  r({ method: "POST", path: "/legal-entities", tag: "Org", summary: "Создать юрлицо", created: true, body: S.legalEntitySchema, handler: ({ ctx, body }) => org.createLegalEntity(ctx, body) }),
  r({ method: "PATCH", path: "/legal-entities/:id", tag: "Org", summary: "Изменить юрлицо", body: S.legalEntitySchema, handler: ({ ctx, params, body }) => org.updateLegalEntity(ctx, params.id, body) }),
  r({ method: "GET", path: "/outlets", tag: "Org", summary: "Торговые точки", handler: ({ ctx }) => org.listOutlets(ctx) }),
  r({ method: "POST", path: "/outlets", tag: "Org", summary: "Создать точку", created: true, body: S.outletSchema, handler: ({ ctx, body }) => org.createOutlet(ctx, body) }),
  r({ method: "PATCH", path: "/outlets/:id", tag: "Org", summary: "Изменить точку", body: S.outletSchema, handler: ({ ctx, params, body }) => org.updateOutlet(ctx, params.id, body) }),

  // ── Открытие бизнеса ──
  r({ method: "GET", path: "/opening/categories", tag: "Opening", summary: "Категории сметы", handler: ({ ctx }) => opening.listCategories(ctx) }),
  r({ method: "GET", path: "/projects", tag: "Opening", summary: "Проекты открытия", handler: ({ ctx }) => opening.listProjects(ctx) }),
  r({ method: "POST", path: "/projects", tag: "Opening", summary: "Создать проект открытия", created: true, body: S.projectSchema, handler: ({ ctx, body }) => opening.createProject(ctx, body) }),
  r({ method: "GET", path: "/projects/:id", tag: "Opening", summary: "Проект: смета, план-факт, задачи, документы", handler: ({ ctx, params }) => opening.getProject(ctx, params.id) }),
  r({ method: "PATCH", path: "/projects/:id", tag: "Opening", summary: "Изменить проект", patch: true, handler: ({ ctx, params, body }) => opening.updateProject(ctx, params.id, body as Record<string, unknown>) }),
  r({ method: "DELETE", path: "/projects/:id", tag: "Opening", summary: "Удалить проект (без подтверждённых оплат)", handler: ({ ctx, params }) => opening.deleteProject(ctx, params.id) }),
  r({ method: "POST", path: "/projects/:id/items", tag: "Opening", summary: "Добавить позицию сметы", created: true, body: S.budgetItemSchema, handler: ({ ctx, params, body }) => opening.createItem(ctx, params.id, body) }),
  r({ method: "PATCH", path: "/budget-items/:id", tag: "Opening", summary: "Изменить позицию сметы", patch: true, handler: ({ ctx, params, body }) => opening.updateItem(ctx, params.id, body as Record<string, unknown>) }),
  r({ method: "DELETE", path: "/budget-items/:id", tag: "Opening", summary: "Удалить позицию сметы", handler: ({ ctx, params }) => opening.deleteItem(ctx, params.id) }),
  r({ method: "POST", path: "/budget-items/:id/payments", tag: "Opening", summary: "Добавить оплату по позиции", created: true, body: S.budgetPaymentSchema, handler: ({ ctx, params, body }) => opening.createPayment(ctx, params.id, body) }),
  r({ method: "POST", path: "/budget-payments/:id/confirm", tag: "Opening", summary: "Подтвердить оплату", body: S.budgetPaymentConfirmSchema, handler: ({ ctx, params, body }) => opening.confirmPayment(ctx, params.id, body.accountId) }),
  r({ method: "DELETE", path: "/budget-payments/:id", tag: "Opening", summary: "Удалить оплату", handler: ({ ctx, params }) => opening.deletePayment(ctx, params.id) }),
  r({ method: "POST", path: "/projects/:id/tasks", tag: "Opening", summary: "Добавить задачу / пункт чек-листа", created: true, body: S.taskSchema, handler: ({ ctx, params, body }) => opening.createTask(ctx, params.id, body) }),
  r({ method: "PATCH", path: "/tasks/:id", tag: "Opening", summary: "Изменить задачу", patch: true, handler: ({ ctx, params, body }) => opening.updateTask(ctx, params.id, body as Record<string, unknown>) }),
  r({ method: "DELETE", path: "/tasks/:id", tag: "Opening", summary: "Удалить задачу", handler: ({ ctx, params }) => opening.deleteTask(ctx, params.id) }),

  // ── Инвестиции ──
  r({ method: "GET", path: "/investments", tag: "Investments", summary: "Участники, вложения, займы, выплаты", handler: ({ ctx }) => inv.overview(ctx) }),
  r({ method: "POST", path: "/participants", tag: "Investments", summary: "Добавить участника ООО", created: true, body: S.participantSchema, handler: ({ ctx, body }) => inv.createParticipant(ctx, body) }),
  r({ method: "GET", path: "/participants/:id", tag: "Investments", summary: "Карточка участника", handler: ({ ctx, params }) => inv.getParticipant(ctx, params.id) }),
  r({ method: "PATCH", path: "/participants/:id", tag: "Investments", summary: "Изменить участника", patch: true, handler: ({ ctx, params, body }) => inv.updateParticipant(ctx, params.id, body as Record<string, unknown>) }),
  r({ method: "DELETE", path: "/participants/:id", tag: "Investments", summary: "Удалить участника", handler: ({ ctx, params }) => inv.deleteParticipant(ctx, params.id) }),
  r({ method: "POST", path: "/participants/:id/contributions", tag: "Investments", summary: "Добавить вклад", created: true, body: S.contributionSchema, handler: ({ ctx, params, body }) => inv.createOperation(ctx, "contribution", params.id, body) }),
  r({ method: "PATCH", path: "/contributions/:id", tag: "Investments", summary: "Изменить вклад", patch: true, handler: ({ ctx, params, body }) => inv.updateOperation(ctx, "contribution", params.id, body as Record<string, unknown>) }),
  r({ method: "DELETE", path: "/contributions/:id", tag: "Investments", summary: "Удалить вклад", handler: ({ ctx, params }) => inv.deleteOperation(ctx, "contribution", params.id) }),
  r({ method: "POST", path: "/participants/:id/loans", tag: "Investments", summary: "Добавить заём участника", created: true, body: S.loanSchema, handler: ({ ctx, params, body }) => inv.createOperation(ctx, "loan", params.id, body) }),
  r({ method: "PATCH", path: "/loans/:id", tag: "Investments", summary: "Изменить заём", patch: true, handler: ({ ctx, params, body }) => inv.updateOperation(ctx, "loan", params.id, body as Record<string, unknown>) }),
  r({ method: "DELETE", path: "/loans/:id", tag: "Investments", summary: "Удалить заём", handler: ({ ctx, params }) => inv.deleteOperation(ctx, "loan", params.id) }),
  r({ method: "POST", path: "/loans/:id/repayments", tag: "Investments", summary: "Добавить погашение займа", created: true, body: S.repaymentSchema, handler: ({ ctx, params, body }) => inv.createRepayment(ctx, params.id, body) }),
  r({ method: "DELETE", path: "/repayments/:id", tag: "Investments", summary: "Удалить погашение", handler: ({ ctx, params }) => inv.deleteRepayment(ctx, params.id) }),
  r({ method: "POST", path: "/participants/:id/payouts", tag: "Investments", summary: "Добавить выплату (дивиденды/возврат)", created: true, body: S.payoutSchema, handler: ({ ctx, params, body }) => inv.createOperation(ctx, "payout", params.id, body) }),
  r({ method: "PATCH", path: "/payouts/:id", tag: "Investments", summary: "Изменить выплату", patch: true, handler: ({ ctx, params, body }) => inv.updateOperation(ctx, "payout", params.id, body as Record<string, unknown>) }),
  r({ method: "DELETE", path: "/payouts/:id", tag: "Investments", summary: "Удалить выплату", handler: ({ ctx, params }) => inv.deleteOperation(ctx, "payout", params.id) }),

  // ── Финансы ──
  r({ method: "GET", path: "/accounts", tag: "Finance", summary: "Счета и остатки", handler: ({ ctx }) => fin.listAccounts(ctx) }),
  r({ method: "POST", path: "/accounts", tag: "Finance", summary: "Создать счёт", created: true, body: S.accountSchema, handler: ({ ctx, body }) => fin.createAccount(ctx, body) }),
  r({ method: "PATCH", path: "/accounts/:id", tag: "Finance", summary: "Изменить счёт", patch: true, handler: ({ ctx, params, body }) => fin.updateAccount(ctx, params.id, body as Record<string, unknown>) }),
  r({ method: "GET", path: "/finance-categories", tag: "Finance", summary: "Статьи доходов и расходов", handler: ({ ctx }) => fin.listFinanceCategories(ctx) }),
  r({ method: "POST", path: "/finance-categories", tag: "Finance", summary: "Создать статью", created: true, body: S.financeCategorySchema, handler: ({ ctx, body }) => fin.createFinanceCategory(ctx, body) }),
  r({ method: "PATCH", path: "/finance-categories/:id", tag: "Finance", summary: "Изменить статью", patch: true, handler: ({ ctx, params, body }) => fin.updateFinanceCategory(ctx, params.id, body as Record<string, unknown>) }),
  r({
    method: "GET", path: "/transactions", tag: "Finance", summary: "Операции (фильтры: from, to, outletId, accountId, status, kind)",
    handler: ({ ctx, query }) => {
      const q = S.periodQuery.extend({ accountId: z.string().optional(), status: z.string().optional(), kind: z.string().optional() }).parse(Object.fromEntries(query));
      return fin.listTransactions(ctx, q);
    },
  }),
  r({ method: "POST", path: "/transactions", tag: "Finance", summary: "Создать операцию или заявку на расход", created: true, body: S.transactionSchema, handler: ({ ctx, body }) => fin.createTransaction(ctx, body) }),
  r({ method: "PATCH", path: "/transactions/:id", tag: "Finance", summary: "Изменить операцию", patch: true, handler: ({ ctx, params, body }) => fin.updateTransaction(ctx, params.id, body as Record<string, unknown>) }),
  r({ method: "DELETE", path: "/transactions/:id", tag: "Finance", summary: "Удалить операцию", handler: ({ ctx, params }) => fin.deleteTransaction(ctx, params.id) }),
  r({ method: "POST", path: "/transactions/:id/approve", tag: "Finance", summary: "Согласовать или отклонить расход", body: z.object({ decision: z.enum(["approve", "reject"]) }), handler: ({ ctx, params, body }) => fin.approveTransaction(ctx, params.id, body.decision) }),
  r({ method: "GET", path: "/finance/report", tag: "Finance", summary: "P&L, Cash Flow, остатки, платёжный календарь", handler: ({ ctx, query }) => fin.financeReport(ctx, S.periodQuery.parse(Object.fromEntries(query))) }),
  r({ method: "GET", path: "/finance/calendar", tag: "Finance", summary: "Платёжный календарь", handler: ({ ctx, query }) => fin.calendar(ctx, S.periodQuery.parse(Object.fromEntries(query))) }),
  r({ method: "GET", path: "/finance/pos-revenue", tag: "Finance", summary: "Настройки переноса выручки кассы", handler: ({ ctx }) => posFin.posFinanceStatus(ctx) }),
  r({ method: "PATCH", path: "/finance/pos-revenue", tag: "Finance", summary: "Сохранить счета и режим переноса выручки кассы", body: O.posFinanceSettingsSchema, handler: ({ ctx, body }) => posFin.upsertPosFinanceSettings(ctx, body) }),
  r({ method: "POST", path: "/finance/pos-revenue/backfill", tag: "Finance", summary: "Перенести выручку уже закрытых смен", body: O.posFinanceBackfillSchema, handler: ({ ctx, body }) => posFin.backfillPosFinance(ctx, body.outletId) }),
  r({
    method: "POST", path: "/finance/import", tag: "Finance", summary: "Импорт выписки (multipart: file, accountId, mode=preview|commit)", multipart: true, maxBodyBytes: 6 * 1024 * 1024,
    handler: async ({ ctx, req }) => {
      const form = await req.formData();
      const file = form.get("file");
      const accountId = String(form.get("accountId") ?? "");
      const mode = form.get("mode") === "commit" ? "commit" : "preview";
      if (!(file instanceof File)) throw badRequest("Файл не передан");
      if (!accountId) throw badRequest("Не выбран счёт");
      return importStatement(ctx, accountId, file, mode);
    },
  }),

  // ── Поставщики ──
  r({ method: "GET", path: "/suppliers", tag: "Suppliers", summary: "Поставщики", handler: ({ ctx }) => sup.listSuppliers(ctx) }),
  r({ method: "GET", path: "/suppliers/compare", tag: "Suppliers", summary: "Сравнение цен поставщиков", handler: ({ ctx }) => sup.comparePrices(ctx) }),
  r({ method: "POST", path: "/suppliers", tag: "Suppliers", summary: "Создать поставщика", created: true, body: S.supplierSchema, handler: ({ ctx, body }) => sup.createSupplier(ctx, body) }),
  r({ method: "GET", path: "/suppliers/:id", tag: "Suppliers", summary: "Карточка поставщика", handler: ({ ctx, params }) => sup.getSupplier(ctx, params.id) }),
  r({ method: "PATCH", path: "/suppliers/:id", tag: "Suppliers", summary: "Изменить поставщика", patch: true, handler: ({ ctx, params, body }) => sup.updateSupplier(ctx, params.id, body as Record<string, unknown>) }),
  r({ method: "DELETE", path: "/suppliers/:id", tag: "Suppliers", summary: "Удалить поставщика", handler: ({ ctx, params }) => sup.deleteSupplier(ctx, params.id) }),
  r({ method: "POST", path: "/suppliers/:id/contacts", tag: "Suppliers", summary: "Добавить контакт", created: true, body: S.supplierContactSchema, handler: ({ ctx, params, body }) => sup.addContact(ctx, params.id, body) }),
  r({ method: "DELETE", path: "/supplier-contacts/:id", tag: "Suppliers", summary: "Удалить контакт", handler: ({ ctx, params }) => sup.deleteContact(ctx, params.id) }),
  r({ method: "POST", path: "/suppliers/:id/prices", tag: "Suppliers", summary: "Добавить цену", created: true, body: S.supplierPriceSchema, handler: ({ ctx, params, body }) => sup.addPrice(ctx, params.id, body) }),
  r({ method: "DELETE", path: "/supplier-prices/:id", tag: "Suppliers", summary: "Удалить цену", handler: ({ ctx, params }) => sup.deletePrice(ctx, params.id) }),

  // ── Файлы ──
  r({
    method: "POST", path: "/attachments", tag: "Files", summary: "Загрузить документ/фото (multipart: file, entityType, entityId)", multipart: true, created: true,
    handler: async ({ ctx, req }) => {
      const form = await req.formData();
      const file = form.get("file");
      if (!(file instanceof File)) throw badRequest("Файл не передан");
      return att.upload(ctx, String(form.get("entityType") ?? ""), String(form.get("entityId") ?? ""), file);
    },
  }),
  r({
    method: "GET", path: "/attachments/:id", tag: "Files", summary: "Скачать файл",
    handler: async ({ ctx, params }) => {
      const { attachment, data } = await att.download(ctx, params.id);
      const image = attachment.mimeType.startsWith("image/");
      const disposition = image ? "inline" : "attachment";
      return new Response(new Uint8Array(data), {
        headers: {
          "Content-Type": attachment.mimeType,
          "Content-Disposition": `${disposition}; filename="file"; filename*=UTF-8''${encodeURIComponent(attachment.fileName)}`,
          "X-Content-Type-Options": "nosniff",
          "Cache-Control": "private, no-store",
        },
      });
    },
  }),
  r({ method: "DELETE", path: "/attachments/:id", tag: "Files", summary: "Удалить файл", handler: ({ ctx, params }) => att.remove(ctx, params.id) }),

  // ── Сервисные ──
  r({ method: "GET", path: "/search", tag: "System", summary: "Глобальный поиск", handler: ({ ctx, query }) => misc.search(ctx, (query.get("q") ?? "").slice(0, 100)) }),
  r({ method: "GET", path: "/notifications", tag: "System", summary: "Уведомления (вычисляются из данных)", handler: ({ ctx }) => misc.notifications(ctx) }),
  r({
    method: "GET", path: "/audit", tag: "System", summary: "Журнал действий",
    handler: ({ ctx, query }) => misc.listAudit(ctx, { entityType: query.get("entityType") ?? undefined, userId: query.get("userId") ?? undefined, action: query.get("action") ?? undefined, cursor: query.get("cursor") ?? undefined, limit: query.get("limit") ? Number(query.get("limit")) : undefined }),
  }),
  r({
    method: "GET", path: "/export/:kind", tag: "Export", summary: "Экспорт в Excel/PDF: transactions, budget, pnl, cashflow, calendar (?format=xlsx|pdf)",
    handler: async ({ req, ctx, params, query }) => {
      const kinds: ExportKind[] = ["transactions", "budget", "pnl", "cashflow", "calendar"];
      if (!kinds.includes(params.kind as ExportKind)) throw badRequest("Неизвестный тип экспорта");
      const format = query.get("format") === "pdf" ? "pdf" : "xlsx";
      try {
        const { doc, fileName } = await buildExport(ctx, params.kind as ExportKind, query);
        const buf = format === "pdf" ? await toPdf(doc) : await toXlsx(doc);
        await audit(ctx, "report.exported", "report", null, { summary: `${params.kind} · ${format}` });
        return fileResponse(buf, fileName, format);
      } catch (e) {
        if (e instanceof AppError && e.code === "step_up_required" && req.headers.get("accept")?.includes("text/html")) {
          return new Response(null, { status: 303, headers: { Location: "/settings#security-confirmation", "Cache-Control": "no-store" } });
        }
        throw e;
      }
    },
  }),
  ...opsRoutes,
  ...messengerRoutes,
  ...posRoutes,
  ...paymentRoutes,
  ...terminalRoutes,
  ...earningsRoutes,
  ...edoRoutes,
  ...coachRoutes,
];
