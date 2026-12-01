import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";

const choiceKey = z.uuid();

export const Route = createFileRoute("/api/mission-choice")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const response = (status: number) =>
          new Response(null, { status, headers: { "Cache-Control": "no-store" } });
        const { appOrigin } = await import("@/lib/auth/app-origin");
        const origin = appOrigin(request);
        if (!origin) return response(503);
        if (request.headers.get("origin") !== origin) return response(403);
        const id = choiceKey.safeParse(request.headers.get("idempotency-key"));
        if (!id.success) return response(400);

        try {
          const { readSessionFromRequest } = await import("@/lib/auth/session");
          const { getPool } = await import("@/lib/db/postgres");
          const { insertMissionChoice } = await import("@/lib/beta-report");
          await insertMissionChoice(
            getPool(),
            id.data,
            !!readSessionFromRequest(request),
            Date.now(),
          );
          return response(204);
        } catch {
          return response(503);
        }
      },
    },
  },
});
