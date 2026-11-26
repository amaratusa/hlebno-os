import "server-only";
import { cookies } from "next/headers";

/** Выбранная в верхней панели торговая точка (cookie), null — все точки. */
export async function currentOutletId(): Promise<string | null> {
  return (await cookies()).get("hos_outlet")?.value || null;
}
