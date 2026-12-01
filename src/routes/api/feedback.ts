import { createFileRoute } from "@tanstack/react-router";
import { feedbackMissionId, githubFeedbackUrl } from "@/lib/feedback";

export const Route = createFileRoute("/api/feedback")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const { searchParams } = new URL(request.url);
        const screen = searchParams.get("screen");
        const headers = { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" };
        if (screen !== "mission" && screen !== "connect") {
          return new Response("Неизвестный экран.", { status: 400, headers });
        }

        const candidate = feedbackMissionId(searchParams.get("mission"));
        let publicId: string | undefined;
        if (candidate) {
          const { publicMission } = await import("@/lib/mcp/missions");
          publicId = (await publicMission(candidate).catch(() => null))?.missionId;
        }
        return new Response(null, {
          status: 303,
          headers: { ...headers, Location: githubFeedbackUrl(screen, publicId) },
        });
      },
    },
  },
});
