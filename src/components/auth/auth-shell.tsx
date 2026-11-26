export function AuthShell({ children, footer }: { children: React.ReactNode; footer?: React.ReactNode }) {
  return (
    <div className="grid min-h-dvh place-items-center bg-background px-4">
      <div className="w-full max-w-sm">
        <div className="mb-8 flex items-center gap-2.5">
          <span className="grid size-9 place-items-center rounded-lg bg-primary text-base font-bold text-primary-foreground">Х</span>
          <div>
            <div className="text-base font-semibold tracking-tight">ХЛЕБНО OS</div>
            <div className="text-xs text-muted-foreground">Система управления сетью пекарен</div>
          </div>
        </div>
        {children}
        {footer && <p className="mt-8 text-xs text-muted-foreground">{footer}</p>}
      </div>
    </div>
  );
}
