import "server-only";

import { and, eq, inArray, isNull, lt, or, sql } from "drizzle-orm";

import { db } from "@/db";
import {
  accounts,
  cities,
  opportunities,
  organizations,
  users,
} from "@/db/schema";
import { OPEN_STAGES, STAGE_MAP } from "@/lib/constants";
import {
  adminSummaryEmail,
  groupByOwner,
  ownerEmail,
  pushMessage,
  type StaleDeal,
} from "@/lib/stale-deals";
import { todayInIndia } from "@/lib/utils";
import { emailConfigured, sendEmail } from "@/server/email";
import { pushToUser } from "@/server/push";

/**
 * The last time anybody wrote down where a deal stands: a note, or a stage
 * change. A deal nobody has touched since it was raised counts from then.
 *
 * Table names spelled out for the reason given at `hasAgreementSql`: inside a
 * subquery a bare column would resolve to the inner table.
 */
export const lastActivitySql = sql<Date>`coalesce((
  select max("opportunity_events"."created_at") from "opportunity_events"
  where "opportunity_events"."opportunity_id" = "opportunities"."id"
    and "opportunity_events"."kind" in ('note', 'stage_changed')
), "opportunities"."created_at")`;

/** Whole India calendar days since then — the same count `daysSince()` gives. */
export const daysSinceActivitySql = sql<number>`(
  (now() at time zone 'Asia/Kolkata')::date - (${lastActivitySql} at time zone 'Asia/Kolkata')::date
)::int`;

/** Every open deal of one organization with no update for `days` or more. */
export async function findStaleDeals(
  organizationId: string,
  days: number,
): Promise<StaleDeal[]> {
  const rows = await db
    .select({
      id: opportunities.id,
      accountName: accounts.name,
      name: opportunities.name,
      city: cities.name,
      stage: opportunities.stage,
      ownerId: opportunities.ownerUserId,
      ownerName: users.name,
      ownerEmail: users.email,
      days: daysSinceActivitySql,
    })
    .from(opportunities)
    .innerJoin(accounts, eq(accounts.id, opportunities.accountId))
    .innerJoin(users, eq(users.id, opportunities.ownerUserId))
    .leftJoin(cities, eq(cities.id, opportunities.cityId))
    .where(
      and(
        eq(opportunities.organizationId, organizationId),
        inArray(opportunities.stage, OPEN_STAGES),
        // Somebody who has left cannot act on a reminder. Their deals still
        // show as needing an update on the Pipeline, for an admin to reassign.
        eq(users.isActive, true),
        sql`${daysSinceActivitySql} >= ${days}`,
      ),
    );
  return rows.map((r) => ({ ...r, days: Number(r.days) }));
}

export const appUrl = () =>
  process.env.APP_URL ??
  (process.env.VERCEL_PROJECT_PRODUCTION_URL
    ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
    : "https://good-deal-crm.vercel.app");

export type ReminderKind = "push" | "email";

/**
 * Claim today for one organization, so a schedule that fires twice — Vercel
 * may deliver a run more than once — sends once. A single UPDATE, so two runs
 * at the same moment cannot both win.
 */
async function claimToday(organizationId: string, kind: ReminderKind, today: string) {
  const column =
    kind === "push" ? organizations.stalePushSentOn : organizations.staleEmailSentOn;
  const won = await db
    .update(organizations)
    .set(kind === "push" ? { stalePushSentOn: today } : { staleEmailSentOn: today })
    .where(
      and(
        eq(organizations.id, organizationId),
        or(isNull(column), lt(column, today)),
      ),
    )
    .returning();
  return won.length > 0;
}

export type ReminderReport = {
  organization: string;
  skipped?: "already sent today" | "email is not set up";
  owners: number;
  deals: number;
  sent: number;
};

/** The daily phone reminder or the Monday email, for every organization. */
export async function runReminders(
  kind: ReminderKind,
  now = new Date(),
): Promise<ReminderReport[]> {
  const today = todayInIndia(now);
  const orgs = await db
    .select({
      id: organizations.id,
      name: organizations.name,
      staleAfterDays: organizations.staleAfterDays,
    })
    .from(organizations);

  const reports: ReminderReport[] = [];
  for (const org of orgs) {
    const report: ReminderReport = { organization: org.name, owners: 0, deals: 0, sent: 0 };
    reports.push(report);
    if (kind === "email" && !emailConfigured()) {
      report.skipped = "email is not set up";
      continue;
    }
    if (!(await claimToday(org.id, kind, today))) {
      report.skipped = "already sent today";
      continue;
    }

    const reminders = groupByOwner(await findStaleDeals(org.id, org.staleAfterDays));
    report.owners = reminders.length;
    report.deals = reminders.reduce((s, r) => s + r.deals.length, 0);

    if (kind === "push") {
      await Promise.all(
        reminders.map(async (r) => {
          await pushToUser(org.id, r.ownerId, pushMessage(r));
          report.sent++;
        }),
      );
      continue;
    }

    const url = appUrl();
    const label = (s: string) => STAGE_MAP[s as keyof typeof STAGE_MAP]?.label ?? s;
    for (const r of reminders) {
      if (await sendEmail({ to: r.ownerEmail, ...ownerEmail(r, org.staleAfterDays, url, label) })) {
        report.sent++;
      }
    }
    // Admins get the summary every Monday, including the good news that
    // nobody is behind — silence would read as the email being broken.
    const admins = await db
      .select({ email: users.email })
      .from(users)
      .where(
        and(
          eq(users.organizationId, org.id),
          eq(users.role, "admin"),
          eq(users.isActive, true),
        ),
      );
    const summary = adminSummaryEmail(reminders, org.staleAfterDays, url);
    for (const a of admins) {
      if (await sendEmail({ to: a.email, ...summary })) report.sent++;
    }
  }
  return reports;
}
