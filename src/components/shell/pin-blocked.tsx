import { Lock } from "lucide-react";

/** Раздел, закрытый для кассира, вошедшего по PIN на кассе точки. */
export function PinBlocked() {
  return (
    <div className="mx-auto mt-10 max-w-sm rounded-2xl border bg-card p-6 text-center" role="alert">
      <Lock className="mx-auto mb-3 size-7 text-muted-foreground" />
      <h1 className="text-base font-semibold">Раздел недоступен на кассе</h1>
      <p className="mt-2 text-sm text-muted-foreground">На кассе точки по PIN открываются касса, мессенджер, задачи и разделы из «Ещё». Остальное — после входа руководителя.</p>
    </div>
  );
}
