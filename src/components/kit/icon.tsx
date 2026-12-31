import {
  Bike, ChartNoAxesCombined, FileSignature, ClipboardList, Croissant, Factory, FileText, Headphones, History, IdCard, Landmark, LayoutDashboard,
  BrainCircuit, Megaphone, Plug, Receipt, ScrollText, Send, Settings, ShoppingBag, Sparkles, Store, Truck, Users, UserPlus, Wallet, Warehouse, ListTodo, MessagesSquare, Calculator, ChefHat, Circle, BadgeRussianRuble, Trophy, Thermometer, ShieldCheck,
  type LucideIcon,
} from "lucide-react";

const ICONS: Record<string, LucideIcon> = {
  Bike, ChartNoAxesCombined, FileSignature, ClipboardList, Croissant, Factory, FileText, Headphones, History, IdCard, Landmark, LayoutDashboard,
  BrainCircuit, Megaphone, Plug, Receipt, ScrollText, Send, Settings, ShoppingBag, Sparkles, Store, Truck, Users, UserPlus, Wallet, Warehouse, ListTodo, MessagesSquare, Calculator, ChefHat, BadgeRussianRuble, Trophy, Thermometer, ShieldCheck,
};

export function ModuleIcon({ name, className }: { name: string; className?: string }) {
  const Icon = ICONS[name] ?? Circle;
  return <Icon className={className} aria-hidden />;
}
