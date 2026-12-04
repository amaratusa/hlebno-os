import { audit } from "../audit";
import { can, assertPerm, type AuthCtx } from "../auth/context";
import { hashToken, randomToken } from "../auth/crypto";
import { assertFreshFactor, factorRequired } from "../auth/privileged-policy";
import { ALL_ENTITIES_ROLES, resolvePermissions } from "../auth/permissions";
import { assertOutlet } from "../auth/outlet-scope";
import { db } from "../db";
import { AppError, badRequest, conflict, forbidden, notFound } from "../errors";
import { hitShared } from "../rate-limit";
import { osButtonUrl, PAIR_CODE, telegramConfig, type TelegramConfig } from "./config";
import { sendBotMessage } from "./client";

const linkedUser = {
  user: { select: {
    id: true, isActive: true, role: true, totpEnabled: true, mustChangePassword: true,
    permissions: true, memberships: { select: { legalEntityId: true } },
    employee: { select: { status: true, outletId: true, legalEntityId: true } },
  } },
} as const;
type Approver = NonNullable<Awaited<ReturnType<typeof findLink>>>["user"];
type OrderScope = { legalEntityId: string; warehouse: { outletId: string | null } };
function findLink(chatId: string) {
  return db.telegramLink.findUnique({ where: { chatId }, include: linkedUser });
}

function hasApprovalRole(u: Approver) {
  if (!u.isActive || u.mustChangePassword || (factorRequired(u.role) && !u.totpEnabled)) return false;
  const perms = resolvePermissions(u.role, u.permissions);
  return perms.has("purchasing.view") && perms.has("purchasing.approve");
}

function mayReceive(u: Approver, order: OrderScope) {
  if (!hasApprovalRole(u)) return false;
  if (!ALL_ENTITIES_ROLES.includes(u.role) && !u.memberships.some((m) => m.legalEntityId === order.legalEntityId)) return false;
  return u.role !== "OUTLET_MANAGER" || Boolean(u.employee?.status === "ACTIVE" && u.employee.outletId &&
    u.employee.outletId === order.warehouse.outletId && u.employee.legalEntityId === order.legalEntityId);
}

function activeConfig() {
  const config = telegramConfig();
  if (!config) throw new AppError(503, "Telegram не настроен в этой версии ОС", "telegram_not_configured");
  return config;
}

function allowedCabinet(ctx: AuthCtx) {
  if (ctx.viaPin || ctx.terminal || ctx.twoFactorPending || ctx.twoFactorSetupRequired || ctx.user.mustChangePassword) {
    throw forbidden("Привязка доступна только в личном кабинете после полного входа");
  }
}

export async function profileTelegram(ctx: AuthCtx) {
  const config = telegramConfig();
  if (!config || ctx.viaPin || ctx.terminal) return null;
  const link = await db.telegramLink.findUnique({ where: { userId: ctx.user.id }, select: { linkedAt: true } });
  if (!link && (!can(ctx, "purchasing.view") || !can(ctx, "purchasing.approve") || ctx.user.mustChangePassword)) return null;
  return { username: config.username, linked: !!link, linkedAt: link?.linkedAt.toISOString() ?? null };
}

export async function pairTelegram(ctx: AuthCtx, code: string) {
  activeConfig();
  allowedCabinet(ctx);
  assertPerm(ctx, "purchasing.view", "purchasing.approve");
  assertFreshFactor(ctx);
  if (!PAIR_CODE.test(code)) throw badRequest("Неверный формат одноразового кода");
  const wait = await hitShared(`telegram:pair:${ctx.user.id}`, { limit: 6, windowMs: 5 * 60_000 });
  if (wait !== null) throw new AppError(429, "Слишком много попыток. Повторите позже", "rate_limited");
  const codeHash = hashToken(`telegram:pair:${code}`);
  await db.$transaction(async (tx) => {
    const row = await tx.telegramPairCode.findUnique({ where: { codeHash } });
    if (!row || (await tx.telegramPairCode.deleteMany({ where: { codeHash, expiresAt: { gt: new Date() } } })).count !== 1) {
      throw badRequest("Код истёк или уже использован. Запросите новый у бота");
    }
    const inserted = await tx.telegramLink.createMany({ data: { userId: ctx.user.id, chatId: row.chatId }, skipDuplicates: true });
    if (!inserted.count) throw conflict("Профиль или Telegram уже привязан. Сначала отключите прежнюю привязку");
    await audit(ctx, "telegram.link", "user", ctx.user.id, { summary: "Подключены уведомления Telegram" }, tx);
  });
  return { linked: true };
}

export async function unlinkTelegram(ctx: AuthCtx) {
  if (ctx.viaPin || ctx.terminal || ctx.twoFactorPending) throw forbidden("Откройте личный кабинет");
  await db.$transaction(async (tx) => {
    const removed = await tx.telegramLink.deleteMany({ where: { userId: ctx.user.id } });
    if (removed.count) await audit(ctx, "telegram.unlink", "user", ctx.user.id, { summary: "Отключены уведомления Telegram" }, tx);
  });
  return { linked: false };
}

const purchaseSelection = { id: true, number: true, status: true, legalEntityId: true, warehouse: { select: { outletId: true } } } as const;

export async function notifyPurchaseApprovers(ctx: AuthCtx, id: string) {
  const config = activeConfig();
  allowedCabinet(ctx);
  assertPerm(ctx, "purchasing.view", "purchasing.edit");
  const order = await db.purchaseOrder.findUnique({ where: { id }, select: purchaseSelection });
  if (!order) throw notFound("Заявка не найдена");
  await assertOutlet(ctx, order.warehouse.outletId, order.legalEntityId);
  if (order.status !== "DRAFT") throw conflict("На согласование можно передать только черновик");
  const wait = await hitShared(`telegram:notify:${ctx.user.id}`, { limit: 15, windowMs: 60_000 });
  if (wait !== null) throw new AppError(429, "Слишком много уведомлений. Повторите позже", "rate_limited");
  const links = await db.telegramLink.findMany({ where: { user: { isActive: true } }, include: linkedUser });
  const result = { eligible: 0, sent: 0, alreadyRequested: 0, failed: 0, uncertain: 0 };
  const button = { text: "Открыть в ХЛЕБНО ОС", url: osButtonUrl(config, `/purchasing/${order.id}`) };

  // В одной заявке обычно 1–3 получателя, обрабатываем параллельно пакетами.
  for (let i = 0; i < links.length; i += 10) {
    await Promise.all(links.slice(i, i + 10).map(async (link) => {
      if (!mayReceive(link.user, order)) return;
      result.eligible++;
      const current = await db.purchaseOrder.findUnique({ where: { id }, select: purchaseSelection });
      if (!current || current.status !== "DRAFT" || current.legalEntityId !== order.legalEntityId || current.warehouse.outletId !== order.warehouse.outletId) return;
      const liveLink = await findLink(link.chatId);
      if (!liveLink || liveLink.userId !== link.userId || !mayReceive(liveLink.user, current)) return;
      const where = { orderId: id, userId: link.userId };
      let reserved;
      try {
        reserved = await db.telegramPurchaseNotice.createMany({ data: where, skipDuplicates: true });
      } catch (e) {
        if ((e as { code?: string })?.code === "P2003") return; // Отвязали Telegram или удалили черновик параллельно.
        throw e;
      }
      if (!reserved.count) { result.alreadyRequested++; return; }
      const delivery = await sendBotMessage(config, link.chatId, `Закупка №${order.number} ждёт согласования. Решение принимается в ХЛЕБНО ОС.`, [button]);
      if (delivery === "sent") {
        await db.telegramPurchaseNotice.updateMany({ where, data: { deliveredAt: new Date() } });
        result.sent++;
      } else if (delivery === "rejected") {
        await db.telegramPurchaseNotice.deleteMany({ where });
        result.failed++;
      } else {
        // Telegram мог принять сообщение до сетевого сбоя. Не дублируем его.
        result.uncertain++;
      }
    }));
  }
  await audit(ctx, "telegram.purchase_requested", "purchaseOrder", id, {
    summary: `Уведомления Telegram для закупки №${order.number}`, after: result,
  });
  return result;
}

export async function handlePrivateCommand(config: TelegramConfig, chatId: string, command: string) {
  const say = (text: string) => sendBotMessage(config, chatId, text);
  switch (command) {
    case "start":
    case "help":
      await sendBotMessage(config, chatId, "ХЛЕБНО ОС • Рабочий кабинет\n\nЗакупки и согласования в одном месте.\n\n/link — подключить уведомления\n/pending — ждут решения\n/done — уже согласованы\n/status — проверить подключение\n/unlink — отключить уведомления\n\nБот не просит пароли и коды 2FA. Решения принимаются только в ОС.", [
        { text: "Открыть закупки", url: osButtonUrl(config, "/purchasing") },
        { text: "Открыть профиль", url: osButtonUrl(config, "/settings") },
      ]);
      return;
    case "link": {
      if (await findLink(chatId)) { await say("Telegram уже привязан. Чтобы отключить: /unlink."); return; }
      const code = randomToken(18);
      const data = { codeHash: hashToken(`telegram:pair:${code}`), expiresAt: new Date(Date.now() + 5 * 60_000) };
      await db.telegramPairCode.deleteMany({ where: { expiresAt: { lt: new Date() } } });
      await db.telegramPairCode.upsert({ where: { chatId }, create: { chatId, ...data }, update: data });
      await sendBotMessage(config, chatId, `Код привязки (5 минут):\n${code}\nСкопируйте его в профиль ХЛЕБНО ОС → Telegram. Никому не пересылайте.`, [
        { text: "Открыть свой профиль", url: osButtonUrl(config, "/settings") },
      ]);
      return;
    }
    case "status":
      await say((await findLink(chatId)) ? "Telegram привязан. /pending — заявки. /unlink — отключить." : "Telegram не привязан. Начните с /link.");
      return;
    case "unlink":
      await db.$transaction(async (tx) => {
        await tx.telegramPairCode.deleteMany({ where: { chatId } });
        const link = await tx.telegramLink.findUnique({ where: { chatId }, select: { userId: true } });
        if (link && (await tx.telegramLink.deleteMany({ where: { chatId, userId: link.userId } })).count) {
          await audit(null, "telegram.unlink_from_bot", "user", link.userId, { summary: "Отключены уведомления в Telegram" }, tx);
        }
      });
      await say("Уведомления отключены. Для новой привязки: /link.");
      return;
    case "pending":
    case "done": {
      const done = command === "done";
      const link = await findLink(chatId);
      if (!link || !hasApprovalRole(link.user)) { await say("Нет доступа к согласованиям. Проверьте права и привязку в ХЛЕБНО ОС."); return; }
      const notices = await db.telegramPurchaseNotice.findMany({
        where: { userId: link.userId, order: done
          ? { status: { in: ["APPROVED", "SENT", "RECEIVED"] }, approvedAt: { gte: new Date(Date.now() - 14 * 86_400_000) } }
          : { status: "DRAFT" } },
        orderBy: done ? { order: { approvedAt: "desc" } } : { reservedAt: "desc" }, take: 100,
        select: { order: { select: purchaseSelection } },
      });
      const visible = notices.filter((n) => mayReceive(link.user, n.order)).slice(0, 10);
      const heading = done
        ? (visible.length ? "✓ Согласованные за 14 дней из заявок, которые вам присылали." : "Нет согласованных заявок за последние 14 дней.")
        : (visible.length ? "◷ Ждут решения. Проверьте сумму и позиции в ХЛЕБНО ОС." : "Нет заявок, переданных вам на согласование.");
      const labels = { DRAFT: "К согласованию", APPROVED: "Согласована", SENT: "Отправлена", RECEIVED: "Принята", CANCELLED: "Отменена" };
      await sendBotMessage(config, chatId, heading, visible.map(({ order }) => ({
        text: `№${order.number} · ${labels[order.status]}`, url: osButtonUrl(config, `/purchasing/${order.id}`),
      })));
      return;
    }
  }
}
