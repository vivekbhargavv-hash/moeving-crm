import { eq } from "drizzle-orm";

import { ReminderSettings } from "@/components/admin/reminders";
import { db } from "@/db";
import { organizations } from "@/db/schema";
import { groupByOwner, STALE_DAYS_DEFAULT } from "@/lib/stale-deals";
import { requireAdmin } from "@/server/auth";
import { emailConfigured } from "@/server/email";
import { findStaleDeals } from "@/server/reminders";

export const dynamic = "force-dynamic";

/**
 * Admin → Reminders: when a deal counts as needing an update, what goes out
 * and when, and who would be reminded if it went out now.
 */
export default async function RemindersPage() {
  const session = await requireAdmin();
  const [org] = await db
    .select({ staleAfterDays: organizations.staleAfterDays })
    .from(organizations)
    .where(eq(organizations.id, session.organizationId));
  const days = org?.staleAfterDays ?? STALE_DAYS_DEFAULT;
  const reminders = groupByOwner(await findStaleDeals(session.organizationId, days));

  return (
    <div className="mx-auto max-w-3xl">
      <div className="mb-4">
        <h1 className="hidden text-xl font-semibold tracking-tight md:block md:text-2xl">
          Reminders
        </h1>
        <p className="text-sm text-muted">
          Deal owners are reminded about open deals nobody has written on — no
          note and no stage change — for the number of days you set here.
        </p>
      </div>
      <ReminderSettings
        staleAfterDays={days}
        pushReady={Boolean(
          process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY,
        )}
        emailReady={emailConfigured()}
        owners={reminders.map((r) => ({
          id: r.ownerId,
          name: r.ownerName,
          count: r.deals.length,
          oldest: r.deals[0]!.days,
        }))}
      />
    </div>
  );
}
