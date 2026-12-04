"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import QRCode from "qrcode";
import { toast } from "sonner";
import { KeyRound, Laptop, ShieldCheck, ShieldAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { PageHeader, Pill, Section } from "@/components/kit/page";
import { ROLE_LABELS, type RoleCode } from "@/lib/labels";
import { formatDateTime } from "@/lib/dates";
import { formatUserAgent } from "@/lib/user-agent";
import { BackupCodes } from "./backup-codes";
import { api, ApiError } from "@/lib/api-client";

type Sess = { id: string; createdAt: string; lastSeenAt: string; ip: string | null; userAgent: string | null; current: boolean };

function err(e: unknown) { toast.error(e instanceof ApiError ? e.message : "Ошибка"); }

export function ProfileView({ user, privileged, factorMandatory, sessions }: {
  user: { name: string; email: string; role: RoleCode; totpEnabled: boolean; mustChangePassword: boolean };
  privileged: boolean;
  factorMandatory: boolean;
  sessions: Sess[];
}) {
  const router = useRouter();
  const [pw, setPw] = useState({ current: "", next: "", repeat: "" });
  const [setup, setSetup] = useState<{ secret: string; uri: string; qr: string } | null>(null);
  const [setupPassword, setSetupPassword] = useState("");
  const [code, setCode] = useState("");
  const [disable, setDisable] = useState({ password: "", code: "" });
  const [freshCode, setFreshCode] = useState("");
  const [factorBusy, setFactorBusy] = useState(false);
  const [busy, setBusy] = useState(false);

  async function changePassword(e: React.FormEvent) {
    e.preventDefault();
    if (pw.next !== pw.repeat) return toast.error("Пароли не совпадают");
    setBusy(true);
    try {
      await api("POST", "/auth/password", { currentPassword: pw.current, newPassword: pw.next });
      toast.success("Пароль изменён, другие сессии завершены");
      setPw({ current: "", next: "", repeat: "" });
      router.refresh();
    } catch (e) { err(e); } finally { setBusy(false); }
  }
  async function start2fa(e: React.FormEvent) {
    e.preventDefault();
    try {
      const r = await api<{ secret: string; otpauthUri: string }>("POST", "/auth/2fa/setup", { password: setupPassword });
      setSetupPassword("");
      setSetup({ secret: r.secret, uri: r.otpauthUri, qr: await QRCode.toDataURL(r.otpauthUri, { margin: 1, width: 200 }) });
    } catch (e) { err(e); }
  }
  async function enable2fa(e: React.FormEvent) {
    e.preventDefault();
    try { await api("POST", "/auth/2fa/enable", { code }); toast.success("Двухфакторная защита включена"); setSetup(null); setCode(""); router.refresh(); } catch (e) { err(e); }
  }
  async function disable2fa(e: React.FormEvent) {
    e.preventDefault();
    try { await api("POST", "/auth/2fa/disable", disable); toast.success("2FA отключена"); setDisable({ password: "", code: "" }); router.refresh(); } catch (e) { err(e); }
  }

  return (
    <>
      <PageHeader title={user.name} description={`${user.email} · ${ROLE_LABELS[user.role]}`} />
      {user.mustChangePassword && (
        <div className="mb-4 rounded-xl border border-warning/40 bg-warning-soft p-3 text-sm dark:bg-warning/10">Пароль задан администратором — смените его на собственный.</div>
      )}
      <div className="grid gap-4 lg:grid-cols-2">
        <Section padded title="Смена пароля" description="Не короче 10 символов, буквы и цифры.">
          <form onSubmit={changePassword} className="space-y-3">
            <div className="space-y-1.5"><Label htmlFor="pw-cur">Текущий пароль</Label><Input id="pw-cur" type="password" autoComplete="current-password" value={pw.current} onChange={(e) => setPw({ ...pw, current: e.target.value })} required /></div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1.5"><Label htmlFor="pw-new">Новый пароль</Label><Input id="pw-new" type="password" autoComplete="new-password" value={pw.next} onChange={(e) => setPw({ ...pw, next: e.target.value })} required minLength={10} /></div>
              <div className="space-y-1.5"><Label htmlFor="pw-rep">Повторите</Label><Input id="pw-rep" type="password" autoComplete="new-password" value={pw.repeat} onChange={(e) => setPw({ ...pw, repeat: e.target.value })} required /></div>
            </div>
            <Button type="submit" size="sm" disabled={busy}><KeyRound /> Сменить пароль</Button>
          </form>
        </Section>

        <Section padded
          title="Двухфакторная защита"
          description="Код из приложения-аутентификатора (Яндекс Ключ, Google Authenticator и др.)."
          actions={user.totpEnabled ? <Pill tone="olive"><ShieldCheck className="size-3" /> Включена</Pill> : <Pill tone={privileged ? "warning" : "neutral"}><ShieldAlert className="size-3" /> Выключена</Pill>}
        >
          {user.totpEnabled ? (
            <>
            {factorMandatory ? <form onSubmit={async (e) => {
              e.preventDefault();
              setFactorBusy(true);
              try {
                await api("POST", "/auth/2fa/step-up", { code: freshCode });
                setFreshCode("");
                toast.success("Подтверждено на 5 минут. Вернитесь к нужному действию.");
              } catch (e) { err(e); } finally { setFactorBusy(false); }
            }} className="space-y-2" id="security-confirmation">
              <p className="text-sm text-muted-foreground">Защита обязательна. Перед изменением прав или выгрузкой финансов введите новый код из приложения.</p>
              <Label htmlFor="fresh-factor">Новый код</Label>
              <Input id="fresh-factor" autoComplete="one-time-code" inputMode="numeric" value={freshCode} onChange={(e) => setFreshCode(e.target.value.replace(/\D/g, "").slice(0, 6))} />
              <Button size="sm" type="submit" disabled={factorBusy || freshCode.length !== 6}>Подтвердить действие</Button>
            </form> : <form onSubmit={disable2fa} className="space-y-3">
              <p className="text-sm text-muted-foreground">Чтобы отключить, введите пароль и текущий код.</p>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <Input type="password" placeholder="Пароль" aria-label="Пароль" value={disable.password} onChange={(e) => setDisable({ ...disable, password: e.target.value })} required />
                <Input inputMode="numeric" placeholder="Код" aria-label="Код" maxLength={6} value={disable.code} onChange={(e) => setDisable({ ...disable, code: e.target.value })} required />
              </div>
              <Button type="submit" size="sm" variant="outline">Отключить 2FA</Button>
            </form>}
            <BackupCodes />
            </>
          ) : setup ? (
            <form onSubmit={enable2fa} className="space-y-3">
              <div className="flex flex-wrap items-start gap-4">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={setup.qr} alt="QR-код для приложения-аутентификатора" className="size-40 rounded-md border bg-white p-1" />
                <div className="min-w-0 flex-1 space-y-1 text-sm">
                  <p>Отсканируйте QR-код или введите ключ вручную:</p>
                  <code className="block rounded bg-muted px-2 py-1 font-mono text-xs break-all select-all">{setup.secret}</code>
                </div>
              </div>
              <div className="flex gap-2">
                <Input inputMode="numeric" autoComplete="one-time-code" placeholder="6 цифр из приложения" aria-label="Код подтверждения" maxLength={6} value={code} onChange={(e) => setCode(e.target.value)} required className="max-w-48" />
                <Button type="submit" size="sm">Включить</Button>
              </div>
            </form>
          ) : (
            <div className="space-y-3 text-sm">
              {privileged && <p className="text-muted-foreground">Ваша роль имеет доступ к финансам или пользователям — 2FA настоятельно рекомендуется.</p>}
              <form onSubmit={start2fa} className="space-y-2">
                <Label htmlFor="setup-2fa-password">Подтвердите пароль</Label>
                <Input id="setup-2fa-password" type="password" autoComplete="current-password" value={setupPassword} onChange={(e) => setSetupPassword(e.target.value)} required />
                <Button type="submit" size="sm"><ShieldCheck /> Настроить 2FA</Button>
              </form>
            </div>
          )}
        </Section>

        <Section padded title="Активные сессии" description="Сессия истекает через 7 дней или после 24 часов бездействия." className="lg:col-span-2">
          <ul className="divide-y text-sm">
            {sessions.map((s) => (
              <li key={s.id} className="flex flex-col gap-2 py-2.5 sm:flex-row sm:items-start sm:gap-3">
                <div className="flex min-w-0 flex-1 items-start gap-3">
                  <Laptop className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                  <div className="min-w-0 flex-1">
                    <div className="break-words" title={s.userAgent ?? undefined}>{formatUserAgent(s.userAgent)}</div>
                    <div className="text-xs text-muted-foreground break-words">
                      <span>IP {s.ip ?? "—"}</span>
                      <span className="hidden sm:inline"> · </span>
                      <span className="block sm:inline">вход {formatDateTime(s.createdAt)}</span>
                      <span className="hidden sm:inline"> · </span>
                      <span className="block sm:inline">активность {formatDateTime(s.lastSeenAt)}</span>
                    </div>
                  </div>
                </div>
                <div className="shrink-0 pl-7 sm:self-center sm:pl-0">
                  {s.current ? <Pill tone="olive">Текущая</Pill> : (
                    <Button size="sm" variant="ghost" onClick={async () => { try { await api("DELETE", `/auth/sessions/${s.id}`); router.refresh(); } catch (e) { err(e); } }}>Завершить</Button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        </Section>
      </div>
    </>
  );
}
