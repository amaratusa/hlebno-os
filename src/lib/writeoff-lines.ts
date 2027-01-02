import { parseQty, type EditLine, type LineFieldErrors } from "@/components/kit/lines-editor";
import { parseRubles } from "@/lib/money";

export type { LineFieldErrors };

/** Проверка строк акта до запроса: пустая позиция, нулевое количество, нечитаемая себестоимость. */
export function writeOffLineIssues(lines: Pick<EditLine, "key" | "ref" | "qty" | "price">[]): {
  ok: boolean;
  errors: Record<string, LineFieldErrors>;
  formError: string | null;
  focusId: string | null;
} {
  if (lines.length === 0) {
    return { ok: false, errors: {}, formError: "Добавьте хотя бы одну позицию", focusId: "writeoff-add-line" };
  }
  const errors: Record<string, LineFieldErrors> = {};
  let focusId: string | null = null;
  for (const line of lines) {
    const issue: LineFieldErrors = {};
    if (!line.ref.trim()) issue.ref = "Выберите позицию";
    if (!parseQty(line.qty)) issue.qty = "Укажите количество больше нуля";
    if (line.price.trim() && parseRubles(line.price) === null) issue.price = "Укажите себестоимость";
    if (!issue.ref && !issue.qty && !issue.price) continue;
    errors[line.key] = issue;
    if (!focusId) focusId = issue.ref ? `line-${line.key}-ref` : issue.qty ? `line-${line.key}-qty` : `line-${line.key}-price`;
  }
  return { ok: Object.keys(errors).length === 0, errors, formError: null, focusId };
}
