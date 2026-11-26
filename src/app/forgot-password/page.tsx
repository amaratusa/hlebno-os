import type { Metadata } from "next";
import { AuthShell } from "@/components/auth/auth-shell";
import { ForgotForm } from "./forgot-form";

export const metadata: Metadata = { title: "Восстановление пароля" };

export default function ForgotPasswordPage() {
  return (
    <AuthShell footer="Если почта не настроена, ссылку на сброс пароля выдаёт администратор в разделе «Настройки → Пользователи».">
      <ForgotForm />
    </AuthShell>
  );
}
