import { Link, useRouterState } from "@tanstack/react-router";
import { Moon, Plug, Shuffle } from "lucide-react";
import { AccountControl } from "@/components/account-session";
import { useAccount } from "@/lib/use-account";
import { keepCatalogSearch } from "@/lib/catalog";
import type { ReactNode } from "react";

const NAV = [
  { to: "/", label: "Задачи" },
  { to: "/list", label: "Проекты" },
  { to: "/fate", label: "Как повезёт" },
  { to: "/log", label: "Журнал" },
] as const;

export function NightShell({ children, home = false }: { children: ReactNode; home?: boolean }) {
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const { entries, ready } = useAccount();
  const selected = pathname.startsWith("/r/")
    ? "/list"
    : pathname.startsWith("/m/")
      ? "/"
      : pathname;
  return (
    <div className="min-h-dvh bg-bg text-fg">
      <header className="night-bar">
        <div className="night-wrap night-nav">
          <Link to="/" className="wordmark" aria-label="After Hours">
            <Moon fill="currentColor" strokeWidth={0} aria-hidden="true" />
            After Hours
          </Link>
          <nav aria-label="Основное меню">
            {NAV.map((item) => (
              <Link
                key={item.to}
                to={item.to}
                activeOptions={{ exact: true }}
                hash={item.to === "/" ? "tasks" : undefined}
                search={item.to === "/list" || item.to === "/fate" ? keepCatalogSearch : undefined}
                className="night-tab"
                data-selected={selected === item.to}
              >
                {item.to === "/fate" && (
                  <Shuffle aria-hidden="true" size={17} className="hidden lg:inline" />
                )}
                {item.label}
                {item.to === "/log" && entries.length > 0 && (
                  <span className="text-xs text-accent">{entries.length}</span>
                )}
              </Link>
            ))}
          </nav>
          <div className="nav-tools">
            <Link
              to="/connect"
              search={{ mission: undefined }}
              className="agent-link"
              aria-label="Подключить агента"
            >
              <Plug aria-hidden="true" size={19} />
              <span>Подключить агента</span>
            </Link>
            <AccountControl />
          </div>
        </div>
      </header>
      <main data-ready={ready} className={home ? "" : "night-wrap night-main"}>
        {children}
      </main>
    </div>
  );
}
