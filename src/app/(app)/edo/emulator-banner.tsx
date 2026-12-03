import { FlaskConical } from "lucide-react";

/** Постоянная плашка: пока оператор — эмулятор, все подписи и статусы ненастоящие. */
export function EmulatorBanner({ detail }: { detail?: string }) {
  return (
    <div role="status" className="mb-4 flex items-start gap-2.5 rounded-lg border border-warning/40 bg-warning/10 px-3 py-2.5 text-sm">
      <FlaskConical className="mt-0.5 size-4 shrink-0 text-warning-foreground" aria-hidden />
      <div className="min-w-0">
        <span className="font-medium">Эмулятор ЭДО.</span>{" "}
        <span className="text-muted-foreground">{detail ?? "Документы учебные, подпись имитируется: КЭП не используется, поставщику и в ФНС ничего не уходит, юридической силы нет."}</span>
      </div>
    </div>
  );
}
