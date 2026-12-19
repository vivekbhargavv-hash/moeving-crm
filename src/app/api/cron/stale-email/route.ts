import { isScheduledCall } from "@/server/cron-auth";
import { runReminders } from "@/server/reminders";

export const dynamic = "force-dynamic";

/**
 * The Monday email: 9am India time (vercel.json, `stale-deals-email`). Each
 * deal owner gets their own list; every admin gets the summary by owner.
 */
export async function GET(request: Request) {
  if (!isScheduledCall(request)) {
    return Response.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  }
  const reports = await runReminders("email");
  return Response.json({ ok: true, reports }, { headers: { "Cache-Control": "no-store" } });
}
