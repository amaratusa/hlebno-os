import { badRequest } from "@/server/errors";

/**
 * Действующее правило OS для заказов с сайта: списать можно не больше баланса
 * и не больше 25% стоимости товаров (без доставки). 1 бонус = 1 ₽.
 */
export const SITE_BONUS_REDEEM_SHARE = 0.25;

export const BONUS_LOGIN_REQUIRED_MESSAGE = "Войдите, чтобы списать бонусы";
export const BONUS_OVER_LIMIT_MESSAGE = "Нельзя списать больше допустимого количества бонусов";

export function maxSiteBonusRedeem(balance: number, subtotalRub: number): number {
  const bal = Math.max(0, Math.floor(Number(balance) || 0));
  const sub = Math.max(0, Math.floor(Number(subtotalRub) || 0));
  return Math.max(0, Math.min(bal, Math.floor(sub * SITE_BONUS_REDEEM_SHARE)));
}

export function resolveSiteBonusRedeem(input: {
  loggedIn: boolean;
  useBonuses: boolean;
  bonusAmount?: number | null;
  balance: number;
  subtotalRub: number;
}): number {
  const requested = input.bonusAmount != null ? Math.floor(input.bonusAmount) : null;
  const wants = input.useBonuses || (requested != null && requested > 0);
  if (!wants) return 0;
  if (!input.loggedIn) throw badRequest(BONUS_LOGIN_REQUIRED_MESSAGE);
  const max = maxSiteBonusRedeem(input.balance, input.subtotalRub);
  if (requested == null) return max; // старый клиент: «списать максимум»
  if (requested < 0) throw badRequest(BONUS_OVER_LIMIT_MESSAGE);
  if (requested > max) throw badRequest(BONUS_OVER_LIMIT_MESSAGE);
  return requested;
}
