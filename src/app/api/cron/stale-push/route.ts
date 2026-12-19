import { isScheduledCall } from "@/server/cron-auth";
import { runReminders } from "@/server/reminders";

export const dynamic = "force-dynamic";

/**
 * The daily phone reminder: weekdays at 10am India time (vercel.json,
 * `stale-deals-push`). Each deal owner with deals that need an update gets one
 * notification listing them.
 */
export async function GET(request: Request) {
  if (!isScheduledCall(request)) {
    return Response.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  }
  const reports = await runReminders("push");
  return Response.json({ ok: true, reports }, { headers: { "Cache-Control": "no-store" } });
}
