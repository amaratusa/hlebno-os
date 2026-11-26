import Link from "next/link";
import { ShieldX } from "lucide-react";
import { Button } from "@/components/ui/button";

export default function Forbidden() {
  return (
    <div className="grid min-h-dvh place-items-center px-4">
      <div className="max-w-sm text-center">
        <ShieldX className="mx-auto size-8 text-muted-foreground" />
        <h1 className="mt-3 text-lg font-semibold">Недостаточно прав</h1>
        <p className="mt-1 text-sm text-muted-foreground">У вашей роли нет доступа к этому разделу. Обратитесь к администратору.</p>
        <Button asChild className="mt-4" variant="outline"><Link href="/">На главную</Link></Button>
      </div>
    </div>
  );
}
