"use client";

import { useState, type ReactNode } from "react";
import { toast } from "sonner";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ApiError } from "@/lib/api-client";
import { kopToInput, parseRubles } from "@/lib/money";
import { cn } from "@/lib/utils";

export type FieldType = "text" | "textarea" | "money" | "number" | "date" | "select" | "checkbox" | "percent" | "email" | "password";

export interface Field {
  name: string;
  label: string;
  type: FieldType;
  options?: { value: string; label: string }[];
  required?: boolean;
  placeholder?: string;
  hint?: ReactNode;
  wide?: boolean;
  /** Разрешить пустое значение у select (null). */
  allowEmpty?: boolean;
  emptyLabel?: string;
  showIf?: (values: Record<string, unknown>) => boolean;
  /** Разрешить отрицательные суммы. */
  signed?: boolean;
}

type Values = Record<string, unknown>;

function toFormValue(f: Field, v: unknown): unknown {
  if (f.type === "money") return typeof v === "number" ? kopToInput(v) : "";
  if (f.type === "percent") return typeof v === "number" ? String(v / 100).replace(".", ",") : "";
  if (f.type === "number") return typeof v === "number" ? String(v).replace(".", ",") : "";
  if (f.type === "checkbox") return !!v;
  return v ?? "";
}

/** Преобразовать значения формы в тело запроса: деньги → копейки, проценты → базисные пункты. */
export function formToPayload(fields: Field[], values: Values): { payload: Values; errors: Record<string, string> } {
  const payload: Values = {};
  const errors: Record<string, string> = {};
  for (const f of fields) {
    if (f.showIf && !f.showIf(values)) continue;
    const raw = values[f.name];
    const str = typeof raw === "string" ? raw.trim() : raw;
    if (f.required && (str === "" || str === undefined || str === null)) {
      errors[f.name] = "Обязательное поле";
      continue;
    }
    switch (f.type) {
      case "money": {
        if (str === "") { payload[f.name] = null; break; }
        const k = parseRubles(String(str));
        if (k === null || (!f.signed && k < 0)) errors[f.name] = "Введите сумму, например 1500 или 1 500,50";
        else payload[f.name] = k;
        break;
      }
      case "percent": {
        if (str === "") { payload[f.name] = null; break; }
        const n = Number(String(str).replace(",", "."));
        if (!Number.isFinite(n) || n < 0 || n > 100) errors[f.name] = "От 0 до 100";
        else payload[f.name] = Math.round(n * 100);
        break;
      }
      case "number": {
        if (str === "") { payload[f.name] = null; break; }
        const n = Number(String(str).replace(",", "."));
        if (!Number.isFinite(n)) errors[f.name] = "Введите число";
        else payload[f.name] = n;
        break;
      }
      case "checkbox": payload[f.name] = !!raw; break;
      case "select": payload[f.name] = str === "" || str === "__none" ? null : str; break;
      default: payload[f.name] = str === "" ? null : str;
    }
  }
  return { payload, errors };
}

export function EntityFormDialog({
  open, onOpenChange, title, description, fields, initial = {}, submitLabel = "Сохранить", onSubmit, children,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  title: string;
  description?: ReactNode;
  fields: Field[];
  initial?: Values;
  submitLabel?: string;
  onSubmit: (payload: Values) => Promise<void>;
  children?: ReactNode;
}) {
  const [values, setValues] = useState<Values>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  // Сброс формы при каждом открытии (паттерн «состояние от предыдущего пропса», без эффекта).
  const [wasOpen, setWasOpen] = useState(false);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      const v: Values = {};
      for (const f of fields) v[f.name] = toFormValue(f, initial[f.name]);
      setValues(v);
      setErrors({});
    }
  }

  const set = (name: string, v: unknown) => setValues((s) => ({ ...s, [name]: v }));

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const { payload, errors: errs } = formToPayload(fields, values);
    setErrors(errs);
    if (Object.keys(errs).length) return;
    setBusy(true);
    try {
      await onSubmit(payload);
      onOpenChange(false);
    } catch (err) {
      if (err instanceof ApiError) {
        const fe = err.details?.fieldErrors ?? {};
        const mapped: Record<string, string> = {};
        for (const [k, v] of Object.entries(fe)) if (v?.[0]) mapped[k] = v[0];
        setErrors(mapped);
        toast.error(err.message);
      } else toast.error("Не удалось сохранить");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-2xl">
        <form onSubmit={submit} noValidate>
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
            {description && <DialogDescription>{description}</DialogDescription>}
          </DialogHeader>
          <div className="grid grid-cols-1 gap-x-4 gap-y-3 py-4 sm:grid-cols-2">
            {fields.filter((f) => !f.showIf || f.showIf(values)).map((f) => (
              <FieldInput key={f.name} field={f} value={values[f.name]} error={errors[f.name]} onChange={(v) => set(f.name, v)} />
            ))}
            {children}
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>Отмена</Button>
            <Button type="submit" disabled={busy}>{busy ? "Сохранение…" : submitLabel}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function FieldInput({ field: f, value, error, onChange }: { field: Field; value: unknown; error?: string; onChange: (v: unknown) => void }) {
  const id = `f-${f.name}`;
  const wide = f.wide || f.type === "textarea";
  const common = { id, "aria-invalid": !!error || undefined, "aria-describedby": error ? `${id}-err` : undefined };
  let control: ReactNode;
  if (f.type === "checkbox") {
    return (
      <div className={cn("flex items-start gap-2 pt-1", wide && "sm:col-span-2")}>
        <Checkbox id={id} checked={!!value} onCheckedChange={(c) => onChange(c === true)} />
        <div className="grid gap-0.5">
          <Label htmlFor={id} className="font-normal">{f.label}</Label>
          {f.hint && <p className="text-xs text-muted-foreground">{f.hint}</p>}
        </div>
      </div>
    );
  }
  if (f.type === "textarea") control = <Textarea {...common} value={String(value ?? "")} onChange={(e) => onChange(e.target.value)} placeholder={f.placeholder} rows={3} />;
  else if (f.type === "select")
    control = (
      <Select value={String(value || (f.allowEmpty ? "__none" : ""))} onValueChange={(v) => onChange(v === "__none" ? "" : v)}>
        <SelectTrigger {...common} className="w-full">
          <SelectValue placeholder={f.placeholder ?? "Выберите"} />
        </SelectTrigger>
        <SelectContent>
          {f.allowEmpty && <SelectItem value="__none">{f.emptyLabel ?? "— не выбрано —"}</SelectItem>}
          {(f.options ?? []).map((o) => (
            <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
          ))}
        </SelectContent>
      </Select>
    );
  else {
    const suffix = f.type === "money" ? "₽" : f.type === "percent" ? "%" : null;
    control = (
      <div className="relative">
        <Input
          {...common}
          type={f.type === "date" ? "date" : f.type === "email" ? "email" : f.type === "password" ? "password" : "text"}
          inputMode={f.type === "money" || f.type === "number" || f.type === "percent" ? "decimal" : undefined}
          value={String(value ?? "")}
          onChange={(e) => onChange(e.target.value)}
          placeholder={f.placeholder}
          className={cn(suffix && "pr-7", (f.type === "money" || f.type === "percent" || f.type === "number") && "num")}
          autoComplete={f.type === "password" ? "new-password" : "off"}
        />
        {suffix && <span className="pointer-events-none absolute top-1/2 right-2.5 -translate-y-1/2 text-xs text-muted-foreground">{suffix}</span>}
      </div>
    );
  }
  return (
    <div className={cn("grid gap-1.5", wide && "sm:col-span-2")}>
      <Label htmlFor={id}>
        {f.label}
        {f.required && <span className="text-destructive">*</span>}
      </Label>
      {control}
      {error ? <p id={`${id}-err`} className="text-xs text-destructive">{error}</p> : f.hint ? <p className="text-xs text-muted-foreground">{f.hint}</p> : null}
    </div>
  );
}
