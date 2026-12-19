import { desc, eq } from "drizzle-orm";
import { headers } from "next/headers";

import { LeadershipLinks } from "@/components/admin/leadership-links";
import { db } from "@/db";
import { leadershipLinks } from "@/db/schema";
import { requireAdmin } from "@/server/auth";

export const dynamic = "force-dynamic";

/**
 * Admin → Leadership links: view-only links to the demand page for people who
 * do not sign in to the CRM.
 */
export default async function LeadershipLinksPage() {
  const session = await requireAdmin();
  const [links, h] = await Promise.all([
    db
      .select({
        id: leadershipLinks.id,
        label: leadershipLinks.label,
        token: leadershipLinks.token,
        createdAt: leadershipLinks.createdAt,
        lastViewedAt: leadershipLinks.lastViewedAt,
        viewCount: leadershipLinks.viewCount,
        revokedAt: leadershipLinks.revokedAt,
      })
      .from(leadershipLinks)
      .where(eq(leadershipLinks.organizationId, session.organizationId))
      .orderBy(desc(leadershipLinks.createdAt)),
    headers(),
  ]);

  // The address as this deployment is reached, like Website leads does.
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "good-deal-crm.vercel.app";
  const proto = h.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https");

  return (
    <div className="mx-auto max-w-3xl">
      <div className="mb-4">
        <h1 className="hidden text-xl font-semibold tracking-tight md:block md:text-2xl">
          Leadership links
        </h1>
        <p className="text-sm text-muted">
          A view-only page of Deployment and Forecast — by city, vehicle category
          and client, in vehicles or rupees — that opens without signing in.
          Make one link per person, so you can switch off just theirs if it is
          ever forwarded.
        </p>
      </div>
      <LeadershipLinks
        base={`${proto}://${host}/view/`}
        links={links.map(({ revokedAt, ...l }) => ({ ...l, revoked: revokedAt !== null }))}
      />
    </div>
  );
}
