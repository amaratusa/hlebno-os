/** Расчёт оплаты курьера по схеме точки: смена, заказ, километр, чаевые. Бонусы («вовремя») считаются отдельно. */

export interface DeliveryPaySettingsInput {
  shiftEnabled: boolean;
  shiftKop: number;
  perOrderEnabled: boolean;
  perOrderKop: number;
  perKmEnabled: boolean;
  perKmKop: number;
  tipsEnabled: boolean;
  bonusesEnabled: boolean;
}

export const EMPTY_PAY_SETTINGS: DeliveryPaySettingsInput = {
  shiftEnabled: false,
  shiftKop: 0,
  perOrderEnabled: false,
  perOrderKop: 0,
  perKmEnabled: false,
  perKmKop: 0,
  tipsEnabled: true,
  bonusesEnabled: true,
};

export function kmFromMeters(meters: number | null | undefined): number {
  if (meters == null || meters < 0) return 0;
  return Math.round(meters) / 1000;
}

export function orderPayout(s: DeliveryPaySettingsInput, opts: { distanceMeters?: number | null; tipKop?: number | null }) {
  const orderKop = s.perOrderEnabled ? Math.max(0, Math.round(s.perOrderKop)) : 0;
  const kmKop = s.perKmEnabled ? Math.max(0, Math.round(kmFromMeters(opts.distanceMeters) * s.perKmKop)) : 0;
  const tipKop = s.tipsEnabled ? Math.max(0, Math.round(opts.tipKop ?? 0)) : 0;
  return { orderKop, kmKop, tipKop, totalKop: orderKop + kmKop + tipKop };
}

export function shiftPayout(s: DeliveryPaySettingsInput): number {
  return s.shiftEnabled ? Math.max(0, Math.round(s.shiftKop)) : 0;
}
