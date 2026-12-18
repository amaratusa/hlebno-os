import {
  Bike, ChartNoAxesCombined, FileSignature, ClipboardList, Croissant, Factory, FileText, History, IdCard, Landmark, LayoutDashboard,
  Megaphone, Plug, Receipt, ScrollText, Settings, ShoppingBag, Sparkles, Store, Truck, Users, Wallet, Warehouse, ListTodo, MessagesSquare, Calculator, ChefHat, Circle, BadgeRussianRuble, Trophy,
  type LucideIcon,
} from "lucide-react";

const ICONS: Record<string, LucideIcon> = {
  Bike, ChartNoAxesCombined, FileSignature, ClipboardList, Croissant, Factory, FileText, History, IdCard, Landmark, LayoutDashboard,
  Megaphone, Plug, Receipt, ScrollText, Settings, ShoppingBag, Sparkles, Store, Truck, Users, Wallet, Warehouse, ListTodo, MessagesSquare, Calculator, ChefHat, BadgeRussianRuble, Trophy,
};

export function ModuleIcon({ name, className }: { name: string; className?: string }) {
  const Icon = ICONS[name] ?? Circle;
  return <Icon className={className} aria-hidden />;
}
