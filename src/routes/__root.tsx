import { createRootRoute, HeadContent, Outlet, Scripts } from "@tanstack/react-router";
import { PageNotFound } from "@/lib/error-component";
import { Toaster } from "sonner";
import { AccountProvider } from "@/components/account-session";
import { getAuthSnapshot } from "@/lib/journal/api";
import appCss from "../styles.css?url";

const APP_NAME = "After Hours";
const APP_DESCRIPTION =
  "Выбирай задачи из открытых проектов, исследуй их со своим агентом и делись результатами.";

export const Route = createRootRoute({
  loader: () => getAuthSnapshot(),
  // The account provider synchronizes changes without reloading a full journal on each link.
  shouldReload: false,
  headers: () => ({ "Cache-Control": "private, no-store" }),
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1" },
      { title: APP_NAME },
      { name: "description", content: APP_DESCRIPTION },
      { name: "theme-color", content: "#0c0a0b" },
      { property: "og:title", content: APP_NAME },
      { property: "og:description", content: APP_DESCRIPTION },
      { property: "og:image", content: "/og.jpg" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
    links: [
      { rel: "icon", type: "image/svg+xml", href: "/favicon.svg" },
      { rel: "manifest", href: "/manifest.webmanifest" },
      { rel: "stylesheet", href: appCss },
    ],
  }),
  notFoundComponent: PageNotFound,
  component: RootDocument,
});

function RootDocument() {
  const snapshot = Route.useLoaderData();
  return (
    <html lang="ru" className="antialiased" suppressHydrationWarning>
      <head>
        <HeadContent />
      </head>
      <body className="bg-bg text-fg">
        <AccountProvider initial={snapshot}>
          <Outlet />
        </AccountProvider>
        <Toaster
          theme="dark"
          position="bottom-center"
          toastOptions={{
            className: "bg-elevated text-fg border-border font-sans text-sm",
          }}
        />
        <Scripts />
      </body>
    </html>
  );
}
