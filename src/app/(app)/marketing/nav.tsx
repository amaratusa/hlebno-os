"use client";
import { SubNav } from "@/components/kit/sub-nav";
export function MarketingNav() {
  return (
    <SubNav
      label="Маркетинг"
      tabs={[
        { href: "/marketing", label: "Кампании", exact: true },
        { href: "/marketing/stories", label: "Истории и скидка" },
        { href: "/marketing/subscriptions", label: "Подписки" },
        { href: "/marketing/broadcasts", label: "Рассылки Telegram" },
        { href: "/marketing/promo-codes", label: "Промокоды" },
      ]}
    />
  );
}
