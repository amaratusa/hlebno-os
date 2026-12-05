"use client";

import Link from "next/link";
import { useState } from "react";
import { Upload } from "lucide-react";
import { api } from "@/lib/api-client";
import { Button } from "@/components/ui/button";
import { Section } from "@/components/kit/page";

type Draft = { id: string; name: string };
type Preview = {
  total: number; errorCount: number; previewToken: string | null;
  errors: { sheet: string; row: number; message: string }[];
  cards: { code: string; name: string; yieldQty: number; ingredientCount: number; product: string | null }[];
};
export function RecipeImportForm() {
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [created, setCreated] = useState<Draft[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function submit(mode: "preview" | "commit") {
    if (!file || busy || (mode === "commit" && !preview?.previewToken)) return;
    if (file.size > 2 * 1024 * 1024) { setError("Файл больше 2 МБ. Разделите техкарты на несколько файлов."); return; }
    setBusy(true);
    setError("");
    const token = preview?.previewToken;
    setPreview(null);
    setCreated(null);
    const form = new FormData();
    form.set("file", file);
    form.set("mode", mode);
    try {
      if (mode === "preview") setPreview(await api<Preview>("POST", "/recipes/import", form));
      else {
        form.set("previewToken", token!);
        const result = await api<{created: Draft[]}>("POST", "/recipes/import", form);
        setCreated(result.created);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Импорт не выполнен.");
    } finally { setBusy(false); }
  }
  return (
    <div className="space-y-4">
      <Section padded title="Файл Excel">
        <p className="mb-3 text-sm text-muted-foreground">Нужен шаблон с листами «Техкарты» и «Ингредиенты». До 2 МБ, 100 техкарт и 3 000 строк состава за один импорт.</p>
        <label className="block text-sm font-medium" htmlFor="recipe-xlsx">Файл .xlsx</label>
        <input id="recipe-xlsx" disabled={busy} className="my-2 block w-full text-sm" type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" onChange={e=>{
          setFile(e.target.files?.[0]??null); setPreview(null); setCreated(null); setError("");
        }} />
        <Button type="button" disabled={!file || busy} onClick={() => void submit("preview")}><Upload /> Проверить файл</Button>
        {busy && <p className="mt-2 text-sm" role="status">Обрабатываем файл…</p>}
        {error && <p className="mt-2 text-sm text-destructive" role="alert">{error}</p>}
      </Section>
      {preview && (
        <Section padded title="Предпросмотр">
          <p className="mb-2 text-sm">Техкарт в файле: {preview.total}. Ошибок: {preview.errorCount}. Пока ничего не сохранено.</p>
          {preview.errorCount > 0 && (
            <>
              <p className="mb-2 text-sm font-medium text-destructive">Исправьте ошибки в Excel и выберите файл заново. Черновики не создаются частично.</p>
              <ul className="mb-3 list-disc space-y-1 pl-5 text-sm" aria-label="Ошибки импорта">
                {preview.errors.map((issue,i)=><li key={i}>{issue.sheet}{issue.row ? ", строка "+issue.row : ""}: {issue.message}</li>)}
              </ul>
              {preview.errorCount > preview.errors.length && <p className="mb-3 text-sm">Показаны первые {preview.errors.length} ошибок.</p>}
            </>
          )}
          {!!preview.cards.length && <ul className="mb-4 space-y-2 text-sm" aria-label="Найденные техкарты">
            {preview.cards.map(c=><li key={c.code}><b>{c.name}</b> ({c.code}) · {c.yieldQty} шт. на партию · строк состава: {c.ingredientCount}{c.product ? " · товар: "+c.product : ""}</li>)}
          </ul>}
          <Button type="button" disabled={!preview.previewToken || busy} onClick={() => void submit("commit")}>Создать черновики</Button>
        </Section>
      )}
      {created && <Section padded title={`Создано черновиков: ${created.length}`}>
        <p className="mb-3 text-sm">Откройте техкарту, чтобы отредактировать её или добавить фото в «Фото и файлы».</p>
        <ul className="list-disc space-y-1 pl-5 text-sm">{created.map(d=><li key={d.id}><Link className="underline" href={`/recipes/${d.id}`}>{d.name}</Link></li>)}</ul>
      </Section>}
    </div>
  );
}

