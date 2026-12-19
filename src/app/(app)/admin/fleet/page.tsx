import { FleetPlanForm } from "@/components/admin/fleet-plan";
import { planningMonths } from "@/lib/fleet-plan";
import { formatDateTimeInIndia, todayInIndia } from "@/lib/utils";
import { requireAdmin } from "@/server/auth";
import { getActiveCities, getFleet, getPlan } from "@/server/fleet";

export const dynamic = "force-dynamic";

/**
 * Admin → Fleet & plan (Vivek, Dec 2026): the vehicles MoEVing owns, by city
 * and category, and the month-end plan. Feeds Plan vs actual on the
 * leadership page; the CRM supplies the demand side.
 */
export default async function FleetPage() {
  const session = await requireAdmin();
  const months = planningMonths(todayInIndia());
  const [cities, fleet, plan] = await Promise.all([
    getActiveCities(session.organizationId),
    getFleet(session.organizationId),
    getPlan(session.organizationId, months[0]!),
  ]);
  const latest = fleet.reduce<(typeof fleet)[number] | null>(
    (a, r) => (!a || r.updatedAt > a.updatedAt ? r : a),
    null,
  );

  return (
    <div className="mx-auto max-w-5xl">
      <div className="mb-4">
        <h1 className="hidden text-xl font-semibold tracking-tight md:block md:text-2xl">Fleet &amp; plan</h1>
        <p className="text-sm text-muted">
          Update once a week. Feeds Plan vs actual on the leadership page — the CRM adds the signed
          demand.
        </p>
      </div>
      <FleetPlanForm
        cities={cities}
        months={months}
        fleet={fleet}
        plan={plan}
        lastSaved={
          latest
            ? `Last saved ${formatDateTimeInIndia(latest.updatedAt)}${latest.updatedBy ? ` by ${latest.updatedBy}` : ""}`
            : null
        }
      />
    </div>
  );
}
