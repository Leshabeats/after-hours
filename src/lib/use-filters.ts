import { useLocation, type HistoryState } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { useAccount } from "./use-account";
import type { LogStatus } from "./journal/types";
import { remember } from "./single-flight";

// The server has no browser history state. Read it after hydration on direct reload.
export function useNavigationState() {
  const { ready } = useAccount();
  const state = useLocation({ select: (location) => location.state });
  return ready ? state : ({} as Partial<HistoryState>);
}

type Filters = Pick<HistoryState, "evening" | "project" | "catalogQuery" | "fate"> & {
  journal?: { filter: LogStatus | ""; query: string };
};
// A private journal query is kept in this document only. History carries an
// opaque location key, so another session cannot recover it after a reload.
const visited = new Map<string, Filters>();

export function usePageFilters<K extends keyof Filters>(
  name: K,
  defaults: NonNullable<Filters[K]>,
) {
  const { ready } = useAccount();
  const location = useLocation();
  const key = location.pathname + ":" + (location.state.__TSR_key ?? location.state.__TSR_index);
  const [edits, setEdits] = useState<NonNullable<Filters[K]>>();
  const { journal, ...navigation } = location.state;
  const fromLink: Filters = {
    ...navigation,
    journal: journal ? visited.get(journal)?.journal : undefined,
  };
  const previous = ready ? (visited.get(key)?.[name] ?? fromLink[name]) : undefined;
  const value = edits ?? previous ?? defaults;
  useEffect(() => {
    if (ready) remember(visited, key, { [name]: value }, 40);
  }, [ready, key, name, value]);
  function update(patch: Partial<NonNullable<Filters[K]>>) {
    setEdits((current) => ({ ...(current ?? value), ...patch }));
  }
  return [value, update, key] as const;
}
