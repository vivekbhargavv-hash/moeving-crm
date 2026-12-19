import "server-only";

import { and, asc, eq, gte } from "drizzle-orm";

import { db } from "@/db";
import { cities, fleetInventory, fleetPlan, users } from "@/db/schema";
import type { Cat } from "@/lib/fleet-plan";

/**
 * Admin's fleet counts and month-end plan, for the Admin screen and the
 * leadership page. Counts only — nothing here is money.
 */
export async function getFleet(organizationId: string) {
  const rows = await db
    .select({
      cityId: fleetInventory.cityId,
      category: fleetInventory.category,
      owned: fleetInventory.owned,
      deployed: fleetInventory.deployed,
      assigned: fleetInventory.assigned,
      updatedAt: fleetInventory.updatedAt,
      updatedBy: users.name,
    })
    .from(fleetInventory)
    .leftJoin(users, eq(users.id, fleetInventory.updatedByUserId))
    .where(eq(fleetInventory.organizationId, organizationId));
  return rows.map((r) => ({ ...r, category: r.category as Cat }));
}

export async function getPlan(organizationId: string, fromMonth: string) {
  const rows = await db
    .select({
      month: fleetPlan.month,
      category: fleetPlan.category,
      target: fleetPlan.target,
      arriving: fleetPlan.arriving,
      updatedAt: fleetPlan.updatedAt,
    })
    .from(fleetPlan)
    .where(and(eq(fleetPlan.organizationId, organizationId), gte(fleetPlan.month, fromMonth)))
    .orderBy(asc(fleetPlan.month));
  return rows.map((r) => ({ ...r, category: r.category as Cat }));
}

export async function getActiveCities(organizationId: string) {
  return db
    .select({ id: cities.id, name: cities.name })
    .from(cities)
    .where(and(eq(cities.organizationId, organizationId), eq(cities.isActive, true)))
    .orderBy(asc(cities.sortOrder), asc(cities.name));
}
