import { FinanceNav } from "./finance-nav";

export default function FinanceLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <FinanceNav />
      {children}
    </>
  );
}
