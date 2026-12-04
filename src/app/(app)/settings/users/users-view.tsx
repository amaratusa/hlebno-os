"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { Copy, Link2, Plus, ShieldCheck, ShieldOff } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { Switch } from "@/components/ui/switch";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { PageHeader, Pill, Section } from "@/components/kit/page";
import { DataTable } from "@/components/kit/data-table";
import { ROLE_LABELS, ROLES, type RoleCode } from "@/lib/labels";
import { formatDateTime } from "@/lib/dates";
import { api, ApiError } from "@/lib/api-client";
import type { listUsers } from "@/server/services/users";

type User = Awaited<ReturnType<typeof listUsers>>[number];
type Opt = { value: string; label: string }[];
type Override = "" | "ALLOW" | "DENY";
const ALL_ENTITY_ROLES: RoleCode[] = ["OWNER", "CEO", "ADMIN"];

export function UsersView({ users, entities, permissions, rolePermissions, protectedRoles, deniedByRole, me }: {
  users: User[]; entities: Opt; permissions: Record<string, string>; rolePermissions: Record<string, string[]>; protectedRoles: RoleCode[]; deniedByRole: Record<string, string[]>; me: { id: string; isOwner: boolean };
}) {
  const router = useRouter();
  const [edit, setEdit] = useState<User | "new" | null>(null);
  return (
    <>
      <PageHeader
        title="Пользователи и роли"
        description="Права проверяются на сервере. Роль задаёт базовый набор, индивидуальные разрешения применяются поверх."
        actions={<Button size="sm" onClick={() => setEdit("new")}><Plus /> Пользователь</Button>}
      />
      <Section>
        <DataTable
          rows={users}
          onRowClick={(u) => setEdit(u)}
          search={(u) => `${u.name} ${u.email}`}
          columns={[
            { key: "name", header: "Сотрудник", sort: (u) => u.name, cell: (u) => <div><div className="font-medium">{u.name}{u.id === me.id && <span className="ml-1 text-xs text-muted-foreground">(вы)</span>}</div><div className="text-xs text-muted-foreground">{u.email}</div></div> },
            { key: "role", header: "Роль", sort: (u) => u.role, cell: (u) => <Pill tone={u.role === "OWNER" ? "dark" : "neutral"}>{ROLE_LABELS[u.role]}</Pill> },
            { key: "state", header: "Статус", cell: (u) => (u.isActive ? <Pill tone="olive">Активен</Pill> : <Pill>Заблокирован</Pill>) },
            { key: "2fa", header: "2FA", hideSm: true, cell: (u) => (u.totpEnabled ? <ShieldCheck className="size-4 text-olive" aria-label="2FA включена" /> : <span className="text-xs text-muted-foreground">нет</span>) },
            { key: "perm", header: "Особые права", hideSm: true, cell: (u) => (u.permissions.length ? <span className="text-xs">{u.permissions.length}</span> : <span className="text-xs text-muted-foreground">—</span>) },
            { key: "last", header: "Последний вход", hideSm: true, sort: (u) => u.lastLoginAt ?? "", cell: (u) => <span className="num text-xs">{u.lastLoginAt ? formatDateTime(u.lastLoginAt) : "—"}</span> },
          ]}
        />
      </Section>
      <Section padded title="Матрица ролей" description="Базовые разрешения каждой роли." className="mt-4">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[900px] text-xs">
            <thead><tr className="border-b"><th className="py-2 text-left font-normal text-muted-foreground">Разрешение</th>{ROLES.map((r) => <th key={r} className="px-1 font-normal text-muted-foreground">{ROLE_LABELS[r]}</th>)}</tr></thead>
            <tbody>
              {Object.entries(permissions).map(([p, label]) => (
                <tr key={p} className="border-b last:border-0"><td className="py-1.5 pr-2">{label}</td>{ROLES.map((r) => <td key={r} className="text-center">{rolePermissions[r]?.includes(p) ? "●" : <span className="text-muted-foreground/40">·</span>}</td>)}</tr>
              ))}
            </tbody>
          </table>
        </div>
      </Section>
      {edit && (
        <UserDialog
          key={edit === "new" ? "new" : edit.id}
          user={edit === "new" ? null : edit}
          entities={entities}
          permissions={permissions}
          rolePermissions={rolePermissions}
          protectedRoles={protectedRoles}
          deniedByRole={deniedByRole}
          me={me}
          onClose={() => setEdit(null)}
          onSaved={() => { setEdit(null); router.refresh(); }}
        />
      )}
    </>
  );
}

function UserDialog({ user, entities, permissions, rolePermissions, protectedRoles, deniedByRole, me, onClose, onSaved }: {
  user: User | null; entities: Opt; permissions: Record<string, string>; rolePermissions: Record<string, string[]>; protectedRoles: RoleCode[]; deniedByRole: Record<string, string[]>; me: { id: string; isOwner: boolean }; onClose: () => void; onSaved: () => void;
}) {
  const self = user?.id === me.id;
  const [name, setName] = useState(user?.name ?? "");
  const [email, setEmail] = useState(user?.email ?? "");
  const [role, setRole] = useState<RoleCode>(user?.role ?? "SELLER");
  const [active, setActive] = useState(user?.isActive ?? true);
  const [password, setPassword] = useState("");
  const [ents, setEnts] = useState<string[]>(user?.legalEntityIds ?? []);
  const [ov, setOv] = useState<Record<string, Override>>(Object.fromEntries((user?.permissions ?? []).map((p) => [p.permission, p.effect])));
  const [busy, setBusy] = useState(false);
  const locked = !!user && protectedRoles.includes(user.role) && !me.isOwner && !self;
  const roles = ROLES.filter((r) => me.isOwner || !protectedRoles.includes(r) || r === user?.role);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const perms = Object.entries(ov).filter(([, v]) => v).map(([permission, effect]) => ({ permission, effect }));
      if (!user) {
        await api("POST", "/users", { email, name, role, password, legalEntityIds: ents });
        toast.success("Пользователь создан. Передайте временный пароль лично — при входе его попросят сменить.");
      } else {
        const changed = JSON.stringify(perms.sort((a, b) => a.permission.localeCompare(b.permission))) !== JSON.stringify([...user.permissions].sort((a, b) => a.permission.localeCompare(b.permission)));
        await api("PATCH", `/users/${user.id}`, {
          name,
          ...(self ? {} : { role, isActive: active, legalEntityIds: ents }),
          ...(changed && !self ? { permissions: perms } : {}),
          ...(password ? { resetPassword: password } : {}),
        });
        toast.success("Сохранено");
      }
      onSaved();
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : "Ошибка");
    } finally { setBusy(false); }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{user ? user.name : "Новый пользователь"}</DialogTitle>
          <DialogDescription>{locked ? "Эту привилегированную учётную запись может изменить только собственник." : self ? "Свою роль и разрешения изменить нельзя." : "Изменение роли, блокировка или сброс пароля завершают сессии пользователя."}</DialogDescription>
        </DialogHeader>
        <form onSubmit={save} className="space-y-4">
          <fieldset disabled={locked} className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5"><Label htmlFor="u-name">Имя</Label><Input id="u-name" value={name} onChange={(e) => setName(e.target.value)} required /></div>
            <div className="space-y-1.5"><Label htmlFor="u-email">Email</Label><Input id="u-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required disabled={!!user} /></div>
            <div className="space-y-1.5">
              <Label>Роль</Label>
              <Select value={role} onValueChange={(v) => setRole(v as RoleCode)} disabled={self || locked}>
                <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                <SelectContent>{roles.map((r) => <SelectItem key={r} value={r}>{ROLE_LABELS[r]}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="u-pass">{user ? "Новый временный пароль" : "Временный пароль"}</Label>
              <Input id="u-pass" type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} required={!user} minLength={10} placeholder={user ? "не менять" : "не короче 10 символов"} />
            </div>
            {user && !self && (
              <label className="flex items-center gap-2 text-sm sm:col-span-2"><Switch checked={active} onCheckedChange={setActive} /> Доступ разрешён</label>
            )}
          </fieldset>

          {!ALL_ENTITY_ROLES.includes(role) && (
            <div className="space-y-2">
              <Label>Доступ к юрлицам</Label>
              {entities.map((e) => (
                <label key={e.value} className="flex items-center gap-2 text-sm">
                  <Checkbox checked={ents.includes(e.value)} disabled={self || locked} onCheckedChange={(c) => setEnts(c ? [...ents, e.value] : ents.filter((x) => x !== e.value))} />
                  {e.label}
                </label>
              ))}
              {ents.length === 0 && <p className="text-xs text-warning">Без юрлица сотрудник не увидит финансовых данных.</p>}
            </div>
          )}

          {user && !self && !locked && (
            <div className="space-y-2">
              <Label>Индивидуальные разрешения</Label>
              <div className="divide-y rounded-lg border">
                {Object.entries(permissions).map(([p, label]) => {
                  const base = rolePermissions[role]?.includes(p);
                  const bounded = deniedByRole[role]?.includes(p);
                  return (
                    <div key={p} className="flex items-center gap-2 px-3 py-1.5 text-sm">
                      <span className="flex-1">{label}</span>
                      <Select disabled={bounded} value={bounded ? "ROLE" : ov[p] || "ROLE"} onValueChange={(v) => setOv({ ...ov, [p]: v === "ROLE" ? "" : (v as Override) })}>
                        <SelectTrigger size="sm" className="w-44"><SelectValue /></SelectTrigger>
                        <SelectContent>
                          <SelectItem value="ROLE">{bounded ? "Закрыто для роли" : `По роли (${base ? "есть" : "нет"})`}</SelectItem>
                          <SelectItem value="ALLOW">Разрешить</SelectItem>
                          <SelectItem value="DENY">Запретить</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
          {user && !self && !locked && <AccessRecovery user={user} onChanged={onSaved} />}
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>Отмена</Button>
            <Button type="submit" disabled={busy || locked}>{user ? "Сохранить" : "Создать"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function AccessRecovery({ user, onChanged }: { user: User; onChanged: () => void }) {
  const [link, setLink] = useState<{ link: string | null; emailed: boolean; expiresInMinutes: number } | null>(null);
  const [busy, setBusy] = useState(false);
  async function makeLink() {
    setBusy(true);
    try { setLink(await api("POST", `/users/${user.id}/reset-link`)); } catch (e) { toast.error(e instanceof ApiError ? e.message : "Ошибка"); } finally { setBusy(false); }
  }
  async function reset2fa() {
    if (!window.confirm(`Сбросить 2FA для ${user.name}? Пользователю потребуется настроить 2FA заново при следующем входе.`)) return;
    setBusy(true);
    try { await api("POST", `/users/${user.id}/reset-2fa`); toast.success("2FA сброшена, сессии пользователя завершены"); onChanged(); } catch (e) { toast.error(e instanceof ApiError ? e.message : "Ошибка"); } finally { setBusy(false); }
  }
  return (
    <div className="space-y-2 rounded-lg border p-3 text-sm">
      <div className="font-medium">Восстановление доступа</div>
      <div className="flex flex-wrap gap-2">
        <Button type="button" size="sm" variant="outline" disabled={busy} onClick={makeLink}><Link2 /> Ссылка для сброса пароля</Button>
        {user.totpEnabled && <Button type="button" size="sm" variant="outline" disabled={busy} onClick={reset2fa}><ShieldOff /> Сбросить 2FA</Button>}
      </div>
      {link && (
        <div className="space-y-1">
          <p className="text-xs text-muted-foreground">{link.emailed ? "Ссылка отправлена на почту пользователя." : "Почта не настроена — передайте ссылку лично."} Действует {link.expiresInMinutes} мин, одноразовая.</p>
          {link.link && <div className="flex gap-2">
            <Input readOnly value={link.link} className="font-mono text-xs" onFocus={(e) => e.currentTarget.select()} aria-label="Ссылка для сброса" />
            <Button type="button" size="icon" variant="outline" aria-label="Копировать" onClick={() => { navigator.clipboard?.writeText(link.link ?? ""); toast.success("Скопировано"); }}><Copy /></Button>
          </div>}
        </div>
      )}
    </div>
  );
}
