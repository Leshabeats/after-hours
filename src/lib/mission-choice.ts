import { parseGithubRef } from "./kinds";

export async function recordMissionChoice(mission?: string) {
  const ref = mission ? parseGithubRef(mission) : null;
  if (!ref || !Number.isSafeInteger(ref.number) || ref.number <= 0) return;
  try {
    await fetch("/api/mission-choice", {
      method: "POST",
      headers: { "Idempotency-Key": crypto.randomUUID() },
      keepalive: true,
    });
  } catch {
    // Copying the assignment remains usable when reporting is unavailable.
  }
}
