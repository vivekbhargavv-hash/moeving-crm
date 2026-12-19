import "server-only";

import { timingSafeEqual } from "node:crypto";

/**
 * Scheduled jobs are web addresses Vercel calls on a timetable, so anyone who
 * guessed one could call it too. Vercel sends `Authorization: Bearer
 * <CRON_SECRET>` with every scheduled call; a request without it is refused,
 * and with no CRON_SECRET set at all every request is refused — the job is off
 * rather than open.
 */
export function isScheduledCall(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  const given = Buffer.from(request.headers.get("authorization") ?? "");
  const expected = Buffer.from(`Bearer ${secret}`);
  return given.length === expected.length && timingSafeEqual(given, expected);
}
