"use client";

import { Pill, type Tone } from "@/components/kit/page";
import { DELIVERY_CARRIER_LABELS, ORDER_SOURCE_LABELS } from "@/lib/labels";

const TONE: Record<string, Tone> = {
  SITE: "olive", PHONE: "info", OUTLET: "neutral", MESSENGER: "info",
  YANDEX_EDA: "warning", KUPER: "olive", OTHER: "neutral",
};

export function SourceBadge({ source }: { source: string }) {
  return <Pill tone={TONE[source] ?? "neutral"}>{ORDER_SOURCE_LABELS[source as keyof typeof ORDER_SOURCE_LABELS] ?? source}</Pill>;
}

export function CarrierBadge({ carrier }: { carrier: string | null | undefined }) {
  if (!carrier) return null;
  return <Pill tone={carrier === "AGGREGATOR" ? "warning" : "info"}>{DELIVERY_CARRIER_LABELS[carrier as keyof typeof DELIVERY_CARRIER_LABELS] ?? carrier}</Pill>;
}
