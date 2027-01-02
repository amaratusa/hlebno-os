"use client";

interface SubRow {
  id: string;
  code: string;
  status: string;
  items: { name: string; qty: number; amount: number }[];
  weekdayLabels: string[];
  slotLabel: string;
  address: string;
  pricePerDelivery: number;
  monthlyEstimate: number;
  paymentLabel: string;
  nextDeliveryDate: string | null;
  customer?: { name: string; phone: string | null; email: string | null };
}

const STATUS_LABELS: Record<string, string> = {
  ACTIVE: "Активна",
  PAUSED: "На паузе",
  CANCELLED: "Отменена",
};

export function SubscriptionsView({ rows }: { rows: SubRow[] }) {
  return (
    <div className="space-y-4 p-4 md:p-6 max-w-5xl">
      <div>
        <h2 className="text-lg font-semibold">Подписки «Утренний хлеб»</h2>
        <p className="text-sm text-muted-foreground">
          Регулярные доставки хлеба с сайта. Оплата работает в режиме мока Сбербанка до подключения реальных ключей.
        </p>
      </div>

      {rows.length === 0 ? (
        <div className="rounded-xl border p-6 text-sm text-muted-foreground">
          Пока нет оформленных подписок.
        </div>
      ) : (
        <div className="space-y-3">
          {rows.map((r) => (
            <div key={r.id} className="rounded-xl border p-4 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="font-medium">
                  {r.code} · {r.customer?.name || "Клиент"} {r.customer?.phone ? `(${r.customer.phone})` : ""}
                </div>
                <span className="text-xs px-2.5 py-1 rounded-full bg-muted font-medium">
                  {STATUS_LABELS[r.status] ?? r.status}
                </span>
              </div>
              <div className="text-sm">
                {r.items.map((it) => `${it.name} × ${it.qty}`).join(", ")}
              </div>
              <div className="text-xs text-muted-foreground flex flex-wrap gap-x-4 gap-y-1">
                <span>Дни: {r.weekdayLabels.join(", ")}</span>
                <span>Слот: {r.slotLabel}</span>
                <span>Адрес: {r.address}</span>
                <span>За доставку: {r.pricePerDelivery} ₽</span>
                <span>Оценка/мес: ≈ {r.monthlyEstimate} ₽</span>
              </div>
              <div className="text-xs text-muted-foreground">{r.paymentLabel}</div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
