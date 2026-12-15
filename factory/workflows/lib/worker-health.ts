/** How a worker stands: the flag a person should look at, or null when nothing needs a look. */
export const workerFlag = (
  stage: string,
  liveness: string,
  reason: unknown,
  updatedAt: number,
  now: number,
): "failed" | "exited" | "stalled" | "unverifiable" | null => {
  if (stage === "failed") return "failed";
  if (stage === "done" || stage === "stopped") return null;
  if (liveness === "exited" && stage !== "needs-you") return "exited";
  if (reason === "stale_status") return "stalled";
  if (liveness === "unverifiable") return "unverifiable";
  const quiet = updatedAt > 0 && now - updatedAt >= 30 * 60_000;
  return liveness === "live" && quiet ? "stalled" : null;
};
