/** Палитра плиток кассы: спокойные «пекарные» оттенки, читаемые в светлой и тёмной теме. */
export const POS_COLORS: Record<string, { label: string; value: string }> = {
  wheat: { label: "Пшеничный", value: "oklch(0.78 0.11 80)" },
  rye: { label: "Ржаной", value: "oklch(0.55 0.07 50)" },
  olive: { label: "Оливковый", value: "oklch(0.62 0.09 120)" },
  berry: { label: "Ягодный", value: "oklch(0.58 0.14 15)" },
  sky: { label: "Голубой", value: "oklch(0.66 0.09 235)" },
  plum: { label: "Сливовый", value: "oklch(0.55 0.1 320)" },
  mint: { label: "Мятный", value: "oklch(0.7 0.09 170)" },
  cocoa: { label: "Какао", value: "oklch(0.45 0.05 40)" },
};
export const POS_COLOR_KEYS = Object.keys(POS_COLORS);

export function posColor(key: string | null | undefined, fallbackIndex = 0): string {
  if (key && POS_COLORS[key]) return POS_COLORS[key].value;
  return POS_COLORS[POS_COLOR_KEYS[Math.abs(fallbackIndex) % POS_COLOR_KEYS.length]].value;
}
