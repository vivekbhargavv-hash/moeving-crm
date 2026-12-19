"use server";

import { and, eq, inArray, sql } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { z } from "zod";

import { db } from "@/db";
import { cities, fleetInventory, fleetPlan } from "@/db/schema";
import { CATS } from "@/lib/fleet-plan";
import { requireAdmin } from "@/server/auth";

type Result = { ok: true } | { ok: false; error: string };

const count = z.number().int("Use whole numbers").min(0, "No negative numbers").max(100_000, "That number is too big");
const category = z.enum(["1t", "1_7t", "hcv"]);

const Input = z.object({
  fleet: z
    .array(z.object({ cityId: z.string().uuid(), category, owned: count, deployed: count, assigned: count }))
    .max(500),
  plan: z
    .array(
      z.object({
        month: z.string().regex(/^\d{4}-\d{2}-01$/),
        category,
        target: count.nullable(),
        arriving: count.nullable(),
      }),
    )
    .max(200),
});

const catLabel = (c: string) => CATS.find((x) => x.key === c)?.label ?? c;

/**
 * Admin → Fleet & plan: saves the whole screen. Each table is one statement
 * (insert, or update where the row exists), so a half-saved table cannot
 * happen even on Neon's HTTP driver, which has no transactions.
 */
export async function saveFleetAndPlan(raw: unknown): Promise<Result> {
  const session = await requireAdmin();
  const parsed = Input.safeParse(raw);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]!.message };
  const { fleet, plan } = parsed.data;

  // Cities come from the browser: only this organization's count.
  const cityIds = [...new Set(fleet.map((r) => r.cityId))];
  const known = cityIds.length
    ? await db
        .select({ id: cities.id, name: cities.name })
        .from(cities)
        .where(and(eq(cities.organizationId, session.organizationId), inArray(cities.id, cityIds)))
    : [];
  const nameOf = new Map(known.map((c) => [c.id, c.name]));
  if (nameOf.size !== cityIds.length) return { ok: false, error: "A city on this screen no longer exists. Reload and try again." };

  const over = fleet.find((r) => r.deployed + r.assigned > r.owned);
  if (over) {
    return {
      ok: false,
      error: `${nameOf.get(over.cityId)} ${catLabel(over.category)}: deployed plus waiting (${over.deployed + over.assigned}) is more than owned (${over.owned}).`,
    };
  }

  const now = new Date();
  if (fleet.length) {
    await db
      .insert(fleetInventory)
      .values(fleet.map((r) => ({ ...r, organizationId: session.organizationId, updatedAt: now, updatedByUserId: session.userId })))
      .onConflictDoUpdate({
        target: [fleetInventory.organizationId, fleetInventory.cityId, fleetInventory.category],
        set: {
          owned: sql`excluded.owned`,
          deployed: sql`excluded.deployed`,
          assigned: sql`excluded.assigned`,
          updatedAt: now,
          updatedByUserId: session.userId,
        },
      });
  }
  if (plan.length) {
    await db
      .insert(fleetPlan)
      .values(plan.map((r) => ({ ...r, organizationId: session.organizationId, updatedAt: now, updatedByUserId: session.userId })))
      .onConflictDoUpdate({
        target: [fleetPlan.organizationId, fleetPlan.month, fleetPlan.category],
        set: {
          target: sql`excluded.target`,
          arriving: sql`excluded.arriving`,
          updatedAt: now,
          updatedByUserId: session.userId,
        },
      });
  }

  revalidatePath("/admin/fleet");
  return { ok: true };
}
