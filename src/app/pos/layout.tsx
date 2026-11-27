import { requireServerCtx } from "@/server/auth/server-ctx";

/** Касса открывается на весь экран, без меню системы. */
export default async function PosLayout({ children }: { children: React.ReactNode }) {
  await requireServerCtx();
  return <div className="h-dvh overflow-hidden">{children}</div>;
}
