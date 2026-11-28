import type { Metadata } from "next";
import { requirePagePerm } from "@/server/auth/server-ctx";
import { listSettings } from "@/server/services/settings";
import { appUrl, smtpConfigured } from "@/server/mailer";
import { aiConfigured, siteConfigured, summarizeAiUsage, telegramConfigured } from "@/server/integrations/others";
import { SystemView } from "./system-view";

export const metadata: Metadata = { title: "Системные настройки" };

export default async function SystemPage() {
  const ctx = await requirePagePerm("settings.manage");
  const s = await listSettings(ctx);
  const aiUsage = await summarizeAiUsage();
  return (
    <SystemView
      settings={{
        aiAllowExternal: s["ai.allowExternal"] === true,
        notifyOrders: s["telegram.notifyOrders"] === true,
        notifyApprovals: s["telegram.notifyApprovals"] === true,
        notifyMessenger: s["telegram.notifyMessenger"] === true,
        onboardingDismissed: s["onboarding.dismissed"] === true,
        displayName: typeof s["company.displayName"] === "string" ? (s["company.displayName"] as string) : "",
      }}
      env={{ smtp: smtpConfigured(), appUrl: appUrl(), rateLimit: process.env.RATE_LIMIT !== "off", site: siteConfigured(), ai: aiConfigured(), telegram: telegramConfigured() }}
      aiUsage={aiUsage}
      canAi={ctx.user.role === "OWNER" || ctx.user.role === "CEO"}
    />
  );
}
