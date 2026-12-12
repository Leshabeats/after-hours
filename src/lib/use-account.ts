import { createContext, useContext, useEffect } from "react";
import type { LogEntry, LogStatus, SessionUser } from "./journal/types";
import type { Mission } from "./kinds";

export type RefreshOptions = { broadcast?: boolean; scope?: "journal" | "reports" | "details" };
type AccountContextValue = {
  sessionTag?: string;
  configured: boolean;
  ready: boolean;
  user: SessionUser | null;
  entries: LogEntry[];
  byId: ReadonlyMap<string, LogEntry>;
  source: "account" | "device";
  unavailable: boolean;
  busy: ReadonlySet<string>;
  take: (mission: Mission, resumeAt?: number) => Promise<boolean>;
  setStatus: (entry: LogEntry, status: LogStatus) => Promise<boolean>;
  interrupt: (entry: LogEntry) => Promise<boolean>;
  drop: (entry: LogEntry) => Promise<boolean>;
  refresh: (options?: RefreshOptions) => Promise<void>;
  signOutUser: () => Promise<void>;
};

export const AccountContext = createContext<AccountContextValue | null>(null);

export function useAccount() {
  const value = useContext(AccountContext);
  if (!value) throw new Error("useAccount must be used inside AccountProvider");
  return value;
}

/** A different window may have changed the server session during a route load.
 * Do not render its hidden reports, spend or owner controls under the old login. */
export function useReportBoard<B>(
  load: { ok: "ready"; sessionTag: string | null; board: B } | { ok: "error" },
) {
  const { sessionTag, refresh } = useAccount();
  const stale = load.ok === "ready" && load.sessionTag !== (sessionTag ?? null);
  useEffect(() => {
    if (stale) void refresh({ scope: "reports" });
  }, [refresh, stale]);
  return load.ok === "ready" && !stale ? load.board : null;
}
