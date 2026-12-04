const DAY = 24 * 60 * 60 * 1000;

type TrackingOrder = {
  status: string;
  createdAt: Date;
  updatedAt: Date;
  dueAt: Date | null;
  delivery: { status: string; deliveredAt: Date | null } | null;
};

/** До двух суток после плановой доставки, максимум 90 дней от создания; после завершения — не более суток. */
export function trackingPrivacy(order: TrackingOrder, now = Date.now()) {
  const started = order.createdAt.getTime();
  const due = order.dueAt?.getTime() ?? started;
  const closed = ["DONE", "CANCELLED"].includes(order.status) || ["DELIVERED", "CANCELLED", "FAILED"].includes(order.delivery?.status ?? "");
  const planned = Math.max(started + 7 * DAY, due + 2 * DAY);
  const closedAt = order.delivery?.deliveredAt ?? order.updatedAt;
  const expiresAt = Math.min(started + 90 * DAY, planned, closed ? closedAt.getTime() + DAY : Infinity);
  return { closed, active: Number.isFinite(expiresAt) && now < expiresAt };
}
