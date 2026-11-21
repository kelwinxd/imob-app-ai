import type { ReactNode } from "react";
import { Link } from "react-router";
import { cn } from "../lib/cn";
import { Button } from "./Button";
import { HomeIcon } from "./icons";

interface AppShellProps {
  userName: string;
  onLogout: () => void;
  loggingOut?: boolean;
  mockAi?: boolean;
  /** Saldo de créditos; undefined enquanto carrega. */
  credits?: number;
  children: ReactNode;
}

export function AppShell({ userName, onLogout, loggingOut, mockAi, credits, children }: AppShellProps) {
  return (
    <div className="min-h-dvh">
      {mockAi && (
        <div role="status" className="bg-amber-400 px-4 py-1.5 text-center text-xs font-semibold text-amber-950">
          Modo de teste: a IA está simulada e as imagens geradas são falsas. Rode “npm run dev” para usar a OpenAI.
        </div>
      )}
      <header className="sticky top-0 z-20 border-b border-stone-200/80 bg-canvas/90 backdrop-blur">
        <div className="mx-auto flex h-14 max-w-5xl items-center justify-between gap-3 px-4">
          <Link to="/" className="flex items-center gap-2 font-semibold text-stone-900">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-brand-600 text-white">
              <HomeIcon size={18} />
            </span>
            <span className="hidden sm:inline">Staging com recibo</span>
          </Link>
          <div className="flex items-center gap-2">
            <Link
              to="/creditos"
              className={cn(
                "rounded-lg px-2 py-1.5 text-sm font-medium hover:bg-stone-100",
                credits === 0 ? "text-red-700" : "text-stone-700",
              )}
            >
              Créditos{credits !== undefined && <span className="ml-1.5 rounded-full bg-stone-100 px-2 py-0.5 text-xs tabular-nums">{credits}</span>}
            </Link>
            <Link to="/perfil" className="rounded-lg px-2 py-1.5 text-sm font-medium text-stone-700 hover:bg-stone-100">Minha marca</Link>
            <span className="hidden max-w-[30vw] truncate text-sm text-stone-600 sm:inline">{userName}</span>
            <Button variant="ghost" size="sm" onClick={onLogout} loading={loggingOut}>
              Sair
            </Button>
          </div>
        </div>
      </header>
      <main className="mx-auto flex max-w-5xl flex-col gap-6 px-4 py-6 pb-28 sm:py-8">{children}</main>
    </div>
  );
}
