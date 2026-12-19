"use server";

import { randomBytes } from "node:crypto";

import { and, eq, isNull } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { z } from "zod";

import { db } from "@/db";
import { leadershipLinks } from "@/db/schema";
import { requireAdmin } from "@/server/auth";

type Result = { ok: true } | { ok: false; error: string };

/** A new view-only link to the leadership page, for one person or group. */
export async function createLeadershipLink(label: string): Promise<Result> {
  const session = await requireAdmin();
  const parsed = z
    .string()
    .trim()
    .min(1, "Say who the link is for")
    .max(80)
    .safeParse(label);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]!.message };

  await db.insert(leadershipLinks).values({
    organizationId: session.organizationId,
    label: parsed.data,
    // 24 random bytes: 32 URL-safe characters, not guessable.
    token: randomBytes(24).toString("base64url"),
    createdByUserId: session.userId,
  });
  revalidatePath("/admin/leadership-links");
  return { ok: true };
}

/** Stops a link working at once. The row stays, with its view count. */
export async function revokeLeadershipLink(id: string): Promise<Result> {
  const session = await requireAdmin();
  const result = await db
    .update(leadershipLinks)
    .set({ revokedAt: new Date() })
    .where(
      and(
        eq(leadershipLinks.id, id),
        eq(leadershipLinks.organizationId, session.organizationId),
        isNull(leadershipLinks.revokedAt),
      ),
    )
    .returning();
  if (!result.length) return { ok: false, error: "That link is not active." };
  revalidatePath("/admin/leadership-links");
  return { ok: true };
}
