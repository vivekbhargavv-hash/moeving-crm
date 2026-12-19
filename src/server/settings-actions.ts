"use server";

import { eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { z } from "zod";

import { db } from "@/db";
import { organizations } from "@/db/schema";
import {
  adminSummaryEmail,
  groupByOwner,
  STALE_DAYS_MAX,
  STALE_DAYS_MIN,
} from "@/lib/stale-deals";
import { requireAdmin } from "@/server/auth";
import { emailConfigured, sendEmail } from "@/server/email";
import { pushToUser } from "@/server/push";
import { appUrl, findStaleDeals } from "@/server/reminders";

type Result = { ok: true; message?: string } | { ok: false; error: string };

/** Admin → Reminders: how many quiet days make a deal "need an update". */
export async function updateStaleDays(value: string): Promise<Result> {
  const session = await requireAdmin();
  const parsed = z.coerce
    .number()
    .int("Use a whole number of days")
    .min(STALE_DAYS_MIN, `At least ${STALE_DAYS_MIN} day`)
    .max(STALE_DAYS_MAX, `At most ${STALE_DAYS_MAX} days`)
    .safeParse(value.trim() === "" ? undefined : value);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]!.message };

  await db
    .update(organizations)
    .set({ staleAfterDays: parsed.data })
    .where(eq(organizations.id, session.organizationId));

  revalidatePath("/admin/reminders");
  revalidatePath("/pipeline");
  return { ok: true };
}

/**
 * Sends the admin pressing it Monday's summary email and a phone
 * notification, now — so "is email set up?" has an answer before Monday.
 * Nothing is sent to anyone else, and the real schedule is not touched.
 */
export async function sendTestReminder(): Promise<Result> {
  const session = await requireAdmin();
  const [org] = await db
    .select({ staleAfterDays: organizations.staleAfterDays })
    .from(organizations)
    .where(eq(organizations.id, session.organizationId));
  const days = org?.staleAfterDays ?? 7;
  const reminders = groupByOwner(await findStaleDeals(session.organizationId, days));
  const total = reminders.reduce((s, r) => s + r.deals.length, 0);

  await pushToUser(session.organizationId, session.userId, {
    title: "Test: reminders are working",
    body: `${total} ${total === 1 ? "deal needs" : "deals need"} an update today.`,
    url: "/pipeline?stale=1&scope=all",
    tag: "stale-deals-test",
  });

  if (!emailConfigured()) {
    return {
      ok: true,
      message:
        "Phone notification sent (if notifications are on for this device). Email is not set up yet, so no email went.",
    };
  }
  const email = adminSummaryEmail(reminders, days, appUrl());
  const sent = await sendEmail({
    to: session.email,
    ...email,
    subject: `[Test] ${email.subject}`,
  });
  return sent
    ? { ok: true, message: `Test email sent to ${session.email}, and a phone notification.` }
    : { ok: false, error: "The email service refused the test. Check the email settings in Vercel." };
}
