import {
  Bike, ChartNoAxesCombined, ClipboardList, Croissant, Factory, FileText, History, IdCard, Landmark, LayoutDashboard,
  Megaphone, Plug, Receipt, ScrollText, Settings, ShoppingBag, Sparkles, Store, Truck, Users, Wallet, Warehouse, ListTodo, MessagesSquare, Calculator, Circle,
  type LucideIcon,
} from "lucide-react";

const ICONS: Record<string, LucideIcon> = {
  Bike, ChartNoAxesCombined, ClipboardList, Croissant, Factory, FileText, History, IdCard, Landmark, LayoutDashboard,
  Megaphone, Plug, Receipt, ScrollText, Settings, ShoppingBag, Sparkles, Store, Truck, Users, Wallet, Warehouse, ListTodo, MessagesSquare, Calculator,
};

export function ModuleIcon({ name, className }: { name: string; className?: string }) {
  const Icon = ICONS[name] ?? Circle;
  return <Icon className={className} aria-hidden />;
}
