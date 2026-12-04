import type { Metadata } from "next";
import { guestTrack } from "@/server/services/ops/delivery-ops";
import { TrackView } from "./track-view";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { referrer: "no-referrer", title: "Статус заказа · ХЛЕБНО", robots: { index: false, follow: false } };

export default async function TrackPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const data = await guestTrack(token).catch(() => null);
  if (!data) {
    return (
      <main className="mx-auto flex min-h-dvh max-w-lg flex-col items-center justify-center px-4 text-center">
        <div className="text-lg font-semibold">Заказ не найден</div>
        <p className="mt-2 text-sm text-muted-foreground">Проверьте ссылку. Ссылка могла устареть. Уточните статус заказа у ХЛЕБНО.</p>
      </main>
    );
  }
  return <TrackView token={token} data={data} />;
}
