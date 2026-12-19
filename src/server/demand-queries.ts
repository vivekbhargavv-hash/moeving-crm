import "server-only";

import { and, eq, inArray, isNull, or, sql } from "drizzle-orm";

import { db } from "@/db";
import {
  accounts,
  cities,
  leadershipLinks,
  opportunities,
  organizations,
  vehicleTypes,
} from "@/db/schema";
import { OPEN_STAGES } from "@/lib/constants";
import type { DemandDeal } from "@/lib/demand";

/**
 * The leadership page has no signed-in person, so the LINK names the
 * organization — the same way an intake key does for website leads. A revoked
 * or unknown token gets nothing.
 */
export async function resolveLeadershipLink(token: string) {
  // Tokens are 32 URL-safe characters; anything else is not worth a query.
  if (!/^[A-Za-z0-9_-]{20,64}$/.test(token)) return null;
  const [row] = await db
    .select({
      id: leadershipLinks.id,
      organizationId: leadershipLinks.organizationId,
      organizationName: organizations.name,
    })
    .from(leadershipLinks)
    .innerJoin(organizations, eq(organizations.id, leadershipLinks.organizationId))
    .where(and(eq(leadershipLinks.token, token), isNull(leadershipLinks.revokedAt)))
    .limit(1);
  return row ?? null;
}

/** Counted after the page is sent, so Admin can see a link is being used. */
export async function recordLeadershipView(id: string) {
  try {
    await db
      .update(leadershipLinks)
      .set({
        viewCount: sql`${leadershipLinks.viewCount} + 1`,
        lastViewedAt: new Date(),
      })
      .where(eq(leadershipLinks.id, id));
  } catch {
    /* a missed count never costs anyone the page */
  }
}

/**
 * One row per deal the page can use: every open deal, and every won deal.
 *
 * Only what the page shows leaves the database — city, category, client,
 * fleet and rent. No owner, no costs, no margins, no notes: a link can be
 * forwarded, and what it cannot carry it cannot leak.
 */
export async function getDemandDeals(organizationId: string): Promise<DemandDeal[]> {
  const rows = await db
    .select({
      stage: opportunities.stage,
      cityId: opportunities.cityId,
      city: cities.name,
      category: vehicleTypes.category,
      accountId: opportunities.accountId,
      client: accounts.name,
      fleetSize: opportunities.fleetSize,
      vehiclesDeployed: opportunities.vehiclesDeployed,
      vehiclesDropped: opportunities.vehiclesDropped,
      price: sql<number | null>`coalesce(${opportunities.revenue}, ${opportunities.price})`,
      expectedCloseDate: opportunities.expectedCloseDate,
      deploymentDate: opportunities.deploymentDate,
    })
    .from(opportunities)
    .innerJoin(accounts, eq(accounts.id, opportunities.accountId))
    .leftJoin(cities, eq(cities.id, opportunities.cityId))
    .leftJoin(vehicleTypes, eq(vehicleTypes.id, opportunities.vehicleTypeId))
    .where(
      and(
        eq(opportunities.organizationId, organizationId),
        or(
          inArray(opportunities.stage, OPEN_STAGES),
          eq(opportunities.stage, "closed_won"),
        ),
      ),
    );
  return rows.map((r) => ({ ...r, price: r.price === null ? null : Number(r.price) }));
}
