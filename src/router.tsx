import { createRouter } from "@tanstack/react-router";
import { AppErrorComponent } from "@/lib/error-component";
import { routeTree } from "./routeTree.gen";
import type { CatalogSearch } from "@/lib/catalog";

declare module "@tanstack/react-router" {
  interface HistoryState {
    catalog?: CatalogSearch;
    evening?: { world: string; query: string; count: number; newOnly: boolean };
    plan?: import("@/lib/starting-tasks").PlanId;
    catalogQuery?: { query: string };
    project?: { kind: import("./lib/kinds").Kind | "all"; query: string };
    fromProject?: boolean;
    fromList?: boolean;
    fate?: { chosen: string };
    journal?: string;
  }
}

export function getRouter() {
  return createRouter({ routeTree, defaultErrorComponent: AppErrorComponent });
}
