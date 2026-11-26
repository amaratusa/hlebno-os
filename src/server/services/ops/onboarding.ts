import { db } from "../../db";
import { can, type AuthCtx } from "../../auth/context";
import { getSetting } from "../settings";

export interface Step { key: string; title: string; detail: string; done: boolean; href: string; optional?: boolean }

/** Первый запуск: чек-лист настройки, вычисляемый из фактических данных. */
export async function onboardingState(ctx: AuthCtx) {
  const ents = { in: ctx.legalEntityIds };
  const [le, outlets, accounts, warehouses, users, products, suppliers, employees, dismissed] = await Promise.all([
    db.legalEntity.findMany({ where: { id: ents } }),
    db.outlet.count({ where: { legalEntityId: ents } }),
    db.account.count({ where: { legalEntityId: ents } }),
    db.warehouse.count({ where: { legalEntityId: ents } }),
    db.user.count({ where: { isActive: true } }),
    db.product.count(),
    db.supplier.count(),
    db.employee.count({ where: { legalEntityId: ents } }),
    getSetting<boolean>("onboarding.dismissed"),
  ]);
  const steps: Step[] = [
    { key: "company", title: "Реквизиты юрлица", detail: "ИНН, КПП, ОГРН и адрес ООО", done: le.some((e) => !!e.inn), href: "/settings/company" },
    { key: "outlets", title: "Торговые точки", detail: "Адреса и статусы точек", done: outlets > 0, href: "/settings/company" },
    { key: "security", title: "Двухфакторная защита", detail: "Включите 2FA и сохраните резервные коды", done: ctx.user.totpEnabled, href: "/settings" },
    { key: "users", title: "Пользователи и роли", detail: "Пригласите команду и назначьте роли", done: users > 1, href: "/settings/users" },
    { key: "accounts", title: "Счета и кассы", detail: "Расчётный счёт, касса, начальные остатки", done: accounts > 0, href: "/finance/accounts" },
    { key: "warehouses", title: "Склады", detail: "Склад сырья и готовой продукции", done: warehouses > 0, href: "/warehouse/settings" },
    { key: "suppliers", title: "Поставщики", detail: "Карточки поставщиков и цены", done: suppliers > 0, href: "/suppliers" },
    { key: "assortment", title: "Ассортимент", detail: "Товары, цены, категории", done: products > 0, href: "/assortment" },
    { key: "staff", title: "Сотрудники", detail: "Карточки и графики смен", done: employees > 0, href: "/staff", optional: true },
    { key: "integrations", title: "Интеграции", detail: "Банк, касса, Telegram — по мере получения доступов", done: false, href: "/integrations", optional: true },
  ];
  const required = steps.filter((s) => !s.optional);
  return {
    steps,
    done: required.filter((s) => s.done).length,
    total: required.length,
    complete: required.every((s) => s.done),
    dismissed: !!dismissed,
    canManage: can(ctx, "settings.manage"),
  };
}
