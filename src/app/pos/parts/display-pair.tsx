"use client";

import { useEffect, useState } from "react";
import QRCode from "qrcode";
import { Copy, ExternalLink, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { toast } from "sonner";

export interface DisplaySession {
  code: string | null;
  url: string | null;
  expiresAt: string;
  outlet: string | null;
}

/** QR и короткий код, чтобы открыть экран покупателя на другом устройстве без входа. */
export function DisplayPairDialog({ open, session, busy, onClose, onOpenHere, onRotate }: { open: boolean; session: DisplaySession | null; busy?: boolean; onClose: () => void; onOpenHere: () => void; onRotate: () => void }) {
  const [qr, setQr] = useState<string | null>(null);
  const href = session?.url && typeof window !== "undefined" ? new URL(session.url, window.location.origin).toString() : null;

  useEffect(() => {
    if (!href) { const t = setTimeout(() => setQr(null), 0); return () => clearTimeout(t); }
    let cancel = false;
    void QRCode.toDataURL(href, { margin: 1, width: 360 }).then((u) => { if (!cancel) setQr(u); });
    return () => { cancel = true; };
  }, [href]);

  const code = session?.code ?? "";
  const pretty = code.length === 6 ? `${code.slice(0, 3)} ${code.slice(3)}` : code;

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Экран покупателя</DialogTitle>
          <DialogDescription>Откройте на втором мониторе этой кассы или на отдельном планшете / дисплее. Экран только показывает заказ, менять чек с него нельзя. Код действует около полутора суток и обновляется, пока касса работает.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-4">
          <Button className="h-12 rounded-xl text-base" onClick={onOpenHere}><ExternalLink className="size-4" /> Открыть на этом устройстве</Button>
          {qr && href && (
            <div className="grid justify-items-center gap-2">
              {/* eslint-disable-next-line @next/next/no-img-element -- QR из data URL */}
              <img src={qr} alt="QR-код экрана покупателя" className="size-52 rounded-xl bg-white p-2" />
              <div className="text-center text-sm text-muted-foreground">Наведите камеру другого устройства на QR — вход не нужен.</div>
            </div>
          )}
          {pretty && (
            <div className="rounded-xl border bg-muted/40 px-4 py-3 text-center">
              <div className="text-xs text-muted-foreground">Или откройте /pos/d и введите код</div>
              <div className="num mt-1 text-3xl font-semibold tracking-[0.25em]">{pretty}</div>
            </div>
          )}
          <div className="flex gap-2">
            <Button variant="outline" className="flex-1 rounded-xl" disabled={!href} onClick={() => { if (!href) return; void navigator.clipboard.writeText(href); toast.success("Ссылка скопирована"); }}><Copy className="size-4" /> Копировать ссылку</Button>
            <Button variant="outline" className="rounded-xl" disabled={busy} onClick={onRotate}><RefreshCw className="size-4" /> Новый код</Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
