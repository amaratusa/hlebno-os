import "server-only";
import { db } from "@/server/db";
import type { AuthCtx } from "@/server/auth/context";
import {
  buildSupportTopicUrl,
  loyaltyTierLabel,
  normalizePhoneDigits,
  samePhone,
} from "@/server/site/support-bot";

export interface SupportTicketItem {
  id: string;
  number: number;
  status: string;
  guestChatId: string;
  guestName: string | null;
  guestUsername: string | null;
  guestPhone: string | null;
  assignedByName: string | null;
  createdAt: string;
  updatedAt: string;
  closedAt: string | null;
  topicUrl: string | null;
  siteLink: {
    phone: string | null;
    telegramUsername: string | null;
    telegramFirstName: string | null;
    createdAt: string;
  } | null;
  customer: {
    id: string;
    name: string;
    phone: string | null;
    email: string | null;
    tier: string;
    cardNumber: string | null;
    bonusBalance: number;
    ordersCount: number;
    totalSpentKop: number;
  } | null;
  profilesDiffer: boolean;
  order: {
    id: string;
    number: number;
    status: string;
    paymentStatus: string;
    isDelivery: boolean;
    totalKop: number;
    outletName: string | null;
    itemsSummary: string[];
    itemsTotalCount: number;
    reviewScore: number | null;
  } | null;
  orderNumber: number | null;
}

export interface SupportDashboardData {
  config: {
    bound: boolean;
    groupChatId: string | null;
    groupTitle: string | null;
    boundByName: string | null;
    boundAt: string | null;
    botUsername: string;
  };
  counts: {
    all: number;
    open: number;
    inProgress: number;
    closed: number;
  };
  tickets: SupportTicketItem[];
}

export interface OrderSupportTicketSummary {
  id: string;
  number: number;
  status: string;
  assignedByName: string | null;
  guestName: string | null;
  guestUsername: string | null;
  createdAt: string;
  updatedAt: string;
  topicUrl: string | null;
}

function formatLineQtyShort(qtyMilli: number): string {
  const v = qtyMilli / 1000;
  return v.toLocaleString("ru-RU", { maximumFractionDigits: 3 }).replace(/\u00a0/g, " ");
}

export async function getSupportDashboard(
  _ctx: AuthCtx,
  filter?: { status?: string; q?: string },
): Promise<SupportDashboardData> {
  const [cfg, rawTickets] = await Promise.all([
    db.supportBotConfig.findUnique({ where: { id: "default" } }),
    db.supportTicket.findMany({
      orderBy: [{ updatedAt: "desc" }],
      take: 200,
    }),
  ]);

  const envGroupId = process.env.SUPPORT_GROUP_CHAT_ID?.trim() || null;
  const effectiveGroupId = cfg?.groupChatId?.trim() || envGroupId;

  const chatIds = [...new Set(rawTickets.map((t) => t.guestChatId))];
  const orderIds = [...new Set(rawTickets.map((t) => t.orderId).filter((v): v is string => Boolean(v)))];
  const orderNumbers = [
    ...new Set(
      rawTickets
        .filter((t) => !t.orderId && t.orderNumber)
        .map((t) => t.orderNumber as number),
    ),
  ];

  const [links, ordersById, ordersByNum] = await Promise.all([
    chatIds.length
      ? db.siteTelegramLink.findMany({
          where: { telegramChatId: { in: chatIds } },
          select: {
            telegramChatId: true,
            phone: true,
            telegramUsername: true,
            telegramFirstName: true,
            createdAt: true,
          },
        })
      : Promise.resolve([]),
    orderIds.length
      ? db.order.findMany({
          where: { id: { in: orderIds }, deliverySimulation: false },
          select: {
            id: true,
            number: true,
            status: true,
            paymentStatus: true,
            isDelivery: true,
            totalKop: true,
            customerId: true,
            recipientPhone: true,
            outlet: { select: { name: true } },
            lines: { select: { name: true, qtyMilli: true, packedQtyMilli: true } },
            review: { select: { score: true } },
          },
        })
      : Promise.resolve([]),
    orderNumbers.length
      ? db.order.findMany({
          where: { number: { in: orderNumbers }, deliverySimulation: false },
          select: {
            id: true,
            number: true,
            status: true,
            paymentStatus: true,
            isDelivery: true,
            totalKop: true,
            customerId: true,
            recipientPhone: true,
            outlet: { select: { name: true } },
            lines: { select: { name: true, qtyMilli: true, packedQtyMilli: true } },
            review: { select: { score: true } },
          },
        })
      : Promise.resolve([]),
  ]);

  const linkMap = new Map(links.map((l) => [l.telegramChatId, l]));
  const orderByIdMap = new Map(ordersById.map((o) => [o.id, o]));
  const orderByNumMap = new Map(ordersByNum.map((o) => [o.number, o]));

  const customerIds = new Set<string>();
  const phoneTails = new Set<string>();
  for (const o of [...ordersById, ...ordersByNum]) {
    if (o.customerId) customerIds.add(o.customerId);
    const d = normalizePhoneDigits(o.recipientPhone);
    if (d) phoneTails.add(d.slice(-10));
  }
  for (const t of rawTickets) {
    const p = t.guestPhone ?? linkMap.get(t.guestChatId)?.phone ?? null;
    const d = normalizePhoneDigits(p);
    if (d) phoneTails.add(d.slice(-10));
  }

  const customerOr: Record<string, unknown>[] = [];
  if (customerIds.size > 0) customerOr.push({ id: { in: [...customerIds] } });
  for (const tail of [...phoneTails].slice(0, 40)) {
    customerOr.push({ phone: { contains: tail } });
  }

  const customers = customerOr.length
    ? await db.customer.findMany({
        where: { OR: customerOr },
        select: {
          id: true,
          name: true,
          phone: true,
          email: true,
          bonusBalance: true,
          totalSpentKop: true,
          storefront: { select: { cardNumber: true } },
          _count: { select: { orders: true } },
        },
        take: 250,
      })
    : [];

  const customerById = new Map(customers.map((c) => [c.id, c]));

  const allItems: SupportTicketItem[] = rawTickets.map((t) => {
    const link = linkMap.get(t.guestChatId) ?? null;
    const order =
      (t.orderId ? orderByIdMap.get(t.orderId) : undefined) ??
      (t.orderNumber ? orderByNumMap.get(t.orderNumber) : undefined) ??
      null;

    const tgPhone = link?.phone ?? t.guestPhone ?? null;
    let cust = order?.customerId ? (customerById.get(order.customerId) ?? null) : null;
    if (!cust) {
      const lookupPhone = tgPhone ?? order?.recipientPhone ?? null;
      if (lookupPhone) {
        cust = customers.find((c) => samePhone(c.phone, lookupPhone)) ?? null;
      }
    }

    let diff = false;
    if (cust) {
      if (tgPhone && cust.phone && !samePhone(tgPhone, cust.phone)) {
        diff = true;
      } else {
        const tgName = (t.guestName || link?.telegramFirstName || "").trim().toLowerCase();
        const cName = cust.name.trim().toLowerCase();
        if (tgName && cName && !samePhone(tgPhone, cust.phone) && tgName !== cName) {
          diff = true;
        }
      }
    }

    return {
      id: t.id,
      number: t.number,
      status: t.status,
      guestChatId: t.guestChatId,
      guestName: t.guestName,
      guestUsername: t.guestUsername ?? link?.telegramUsername ?? null,
      guestPhone: tgPhone,
      assignedByName: t.assignedByName,
      createdAt: t.createdAt.toISOString(),
      updatedAt: t.updatedAt.toISOString(),
      closedAt: t.closedAt ? t.closedAt.toISOString() : null,
      topicUrl: buildSupportTopicUrl(t.groupChatId, t.topicId),
      siteLink: link
        ? {
            phone: link.phone,
            telegramUsername: link.telegramUsername,
            telegramFirstName: link.telegramFirstName,
            createdAt: link.createdAt.toISOString(),
          }
        : null,
      customer: cust
        ? {
            id: cust.id,
            name: cust.name,
            phone: cust.phone,
            email: cust.email,
            tier: loyaltyTierLabel(cust.totalSpentKop),
            cardNumber: cust.storefront?.cardNumber ?? null,
            bonusBalance: cust.bonusBalance,
            ordersCount: cust._count.orders,
            totalSpentKop: Number(cust.totalSpentKop),
          }
        : null,
      profilesDiffer: diff,
      order: order
        ? {
            id: order.id,
            number: order.number,
            status: order.status,
            paymentStatus: order.paymentStatus,
            isDelivery: order.isDelivery,
            totalKop: Number(order.totalKop),
            outletName: order.outlet?.name ?? null,
            itemsSummary: order.lines
              .slice(0, 4)
              .map((l) => `${l.name} × ${formatLineQtyShort(l.packedQtyMilli ?? l.qtyMilli)}`),
            itemsTotalCount: order.lines.length,
            reviewScore: order.review?.score ?? null,
          }
        : null,
      orderNumber: order?.number ?? t.orderNumber ?? null,
    };
  });

  const counts = {
    all: allItems.length,
    open: allItems.filter((i) => i.status === "OPEN").length,
    inProgress: allItems.filter((i) => i.status === "IN_PROGRESS").length,
    closed: allItems.filter((i) => i.status === "CLOSED").length,
  };

  let filtered = allItems;
  const statusFilter = (filter?.status ?? "").toUpperCase();
  if (statusFilter === "OPEN" || statusFilter === "IN_PROGRESS" || statusFilter === "CLOSED") {
    filtered = filtered.filter((i) => i.status === statusFilter);
  }

  const qRaw = (filter?.q ?? "").trim().toLowerCase();
  if (qRaw) {
    const qDigits = qRaw.replace(/\D/g, "");
    filtered = filtered.filter((i) => {
      const hay = [
        `#${i.number}`,
        String(i.number),
        i.orderNumber ? `№${i.orderNumber}` : "",
        i.orderNumber ? String(i.orderNumber) : "",
        i.guestName ?? "",
        i.guestUsername ? `@${i.guestUsername}` : "",
        i.guestPhone ?? "",
        i.customer?.name ?? "",
        i.customer?.phone ?? "",
        i.customer?.email ?? "",
        i.assignedByName ?? "",
      ]
        .join(" ")
        .toLowerCase();
      if (hay.includes(qRaw)) return true;
      if (qDigits.length >= 4) {
        const phoneHay = [i.guestPhone ?? "", i.customer?.phone ?? ""]
          .join(" ")
          .replace(/\D/g, "");
        if (phoneHay.includes(qDigits)) return true;
      }
      return false;
    });
  }

  return {
    config: {
      bound: Boolean(effectiveGroupId),
      groupChatId: effectiveGroupId,
      groupTitle: cfg?.groupTitle ?? null,
      boundByName: cfg?.boundByName ?? null,
      boundAt: cfg?.boundAt ? cfg.boundAt.toISOString() : null,
      botUsername: "ladno_support_agent",
    },
    counts,
    tickets: filtered,
  };
}

export async function getOrderSupportTickets(
  orderId: string,
  orderNumber: number,
): Promise<OrderSupportTicketSummary[]> {
  const rows = await db.supportTicket.findMany({
    where: {
      OR: [{ orderId }, { orderNumber }],
    },
    orderBy: { createdAt: "desc" },
    take: 20,
  });

  return rows.map((t) => ({
    id: t.id,
    number: t.number,
    status: t.status,
    assignedByName: t.assignedByName,
    guestName: t.guestName,
    guestUsername: t.guestUsername,
    createdAt: t.createdAt.toISOString(),
    updatedAt: t.updatedAt.toISOString(),
    topicUrl: buildSupportTopicUrl(t.groupChatId, t.topicId),
  }));
}
