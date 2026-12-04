"use client";

import { useRef, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Paperclip, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { EmptyState } from "./page";
import { useConfirm } from "./confirm";
import { api, ApiError } from "@/lib/api-client";
import { formatDateTime } from "@/lib/dates";

interface Att { id: string; fileName: string; sizeBytes: number; createdAt: string; mimeType: string; label?: string }

function size(b: number) {
  return b > 1024 * 1024 ? `${(b / 1024 / 1024).toFixed(1)} МБ` : `${Math.max(1, Math.round(b / 1024))} КБ`;
}

export function Attachments({ entityType, entityId, items, canEdit, icon, uploadIcon, onChanged, publishPhoto = false }: {
  entityType: string; entityId: string; items: Att[]; canEdit: boolean; icon?: ReactNode; uploadIcon?: ReactNode; onChanged?: () => void; publishPhoto?: boolean;
}) {
  const router = useRouter();
  const confirm = useConfirm();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const changed = onChanged ?? (() => router.refresh());

  async function upload(files: FileList | null) {
    if (!files?.length) return;
    if (publishPhoto && !(await confirm({
      title: "Опубликовать фото для покупателей?",
      description: "Изображение станет видно на экране покупателя. Не публикуйте декларации и служебные изображения.",
      confirmLabel: "Опубликовать",
    }))) { if (input.current) input.current.value = ""; return; }
    setBusy(true);
    try {
      for (const f of Array.from(files)) {
        const form = new FormData();
        form.set("file", f);
        form.set("entityType", entityType);
        form.set("entityId", entityId);
        await api("POST", "/attachments", form);
      }
      toast.success(publishPhoto ? "Фото опубликовано" : "Файл загружен");
      changed();
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : "Не удалось загрузить");
    } finally {
      setBusy(false);
      if (input.current) input.current.value = "";
    }
  }

  return (
    <div>
      {canEdit && (
        <div className="flex items-center gap-2 border-b px-4 py-2">
          <input ref={input} type="file" multiple={!publishPhoto} className="hidden" onChange={(e) => upload(e.target.files)} accept={publishPhoto ? ".jpg,.jpeg,.png,.webp" : ".pdf,.jpg,.jpeg,.png,.webp,.heic,.xlsx,.xls,.docx,.doc,.csv,.txt"} />
          <Button size="sm" variant="outline" disabled={busy} onClick={() => input.current?.click()}>{uploadIcon ?? <Paperclip />} {busy ? "Загрузка…" : publishPhoto ? "Опубликовать фото" : "Загрузить файл"}</Button>
        </div>
      )}
      {items.length === 0 ? (
        <EmptyState icon={icon} title="Файлов нет" />
      ) : (
        <ul className="divide-y">
          {items.map((a) => (
            <li key={a.id} className="group flex items-center gap-3 px-4 py-2 text-sm">
              <Paperclip className="size-3.5 shrink-0 text-muted-foreground" />
              <a href={`/api/v1/attachments/${a.id}`} className="min-w-0 flex-1 truncate hover:underline">{a.fileName}</a>
              {a.label && <span className="hidden truncate text-xs text-muted-foreground sm:inline">{a.label}</span>}
              <span className="num shrink-0 text-xs text-muted-foreground">{size(a.sizeBytes)}</span>
              <span className="hidden shrink-0 text-xs text-muted-foreground md:inline">{formatDateTime(a.createdAt)}</span>
              {canEdit && (
                <Button variant="ghost" size="icon-xs" aria-label="Удалить файл" className="opacity-60 group-hover:opacity-100"
                  onClick={async () => {
                    if (!(await confirm({ title: `Удалить «${a.fileName}»?`, confirmLabel: "Удалить", destructive: true }))) return;
                    try { await api("DELETE", `/attachments/${a.id}`); toast.success("Файл удалён"); changed(); } catch (e) { toast.error(e instanceof ApiError ? e.message : "Ошибка"); }
                  }}>
                  <Trash2 />
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
