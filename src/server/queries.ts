import "server-only";

import {
  and,
  asc,
  desc,
  eq,
  gte,
  ilike,
  inArray,
  isNotNull,
  isNull,
  lte,
  or,
  sql,
} from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { cache } from "react";

import { db } from "@/db";
import {
  accounts,
  agreements,
  costDefaults,
  deploymentEvents,
  leads,
  cities,
  lostReasons,
  opportunities,
  opportunityEvents,
  organizations,
  stageProbabilities,
  users,
  vehicleTypes,
} from "@/db/schema";
import type { AgreementType, LeadStatus, SalesStage } from "@/db/schema";
import { DEFAULT_STAGE_PROBABILITY, OPEN_STAGES } from "@/lib/constants";
import {
  periodStart,
  summarizeDashboard,
  type DashboardPeriod,
} from "@/lib/dashboard";
import type { CostDefault } from "@/lib/cost-defaults";
import { dayBefore, forecastColumn, OVERDUE } from "@/lib/forecast";
import { STALE_DAYS_DEFAULT } from "@/lib/stale-deals";
import { isVehicleCategory } from "@/lib/vehicle-categories";
import { todayInIndia } from "@/lib/utils";
import { requireSession } from "@/server/auth";
import { daysSinceActivitySql } from "@/server/reminders";

export type OpportunityCard = {
  id: string;
  name: string;
  accountName: string;
  stage: SalesStage;
  city: string | null;
  cityId: string | null;
  vehicleType: string | null;
  vehicleTypeId: string | null;
  fleetSize: number;
  price: number | null;
  value: number;
  driverType: string | null;
  chargingScope: string | null;
  /** What one truck costs to run for a month — the figure the pipeline shows. */
  costPerVehicle: number | null;
  totalCost: number | null;
  /** Deal-level, computed by Postgres: per-vehicle figure x fleet. */
  totalRevenue: number | null;
  grossMargin: number | null;
  /** Identical per vehicle and per deal — the fleet cancels out. */
  marginPct: number | null;
  /** Set when this deal grew out of an earlier one for the same customer. */
  parentOpportunityId: string | null;
  expectedCloseDate: string | null;
  /** Pencilled in at Contracting, or committed at Closed Won. */
  deploymentDate: string | null;
  /** How many of the fleet are on the road. */
  vehiclesDeployed: number;
  updatedAt: Date;
  ownerName: string;
  ownerId: string;
  /**
   * Is there a signed agreement behind this deal — one for the whole
   * customer, for this deal, or for the deal it grew out of. Only meaningful
   * on a won deal, which is the only place the Pipeline says "No agreement".
   */
  hasAgreement: boolean;
  /** India calendar days since the last note or stage change. */
  daysSinceUpdate: number;
  /**
   * Open, and quiet for at least the admin's number of days — the "Needs
   * update" badge, and what the daily reminder lists (`lib/stale-deals.ts`).
   */
  needsUpdate: boolean;
};

export type OpportunityFilters = {
  /** One customer's deals — the customer page. */
  accountId?: string;
  cityId?: string;
  ownerUserId?: string;
  vehicleTypeId?: string;
  stage?: SalesStage;
  from?: string;
  to?: string;
  mineOnly?: boolean;
  /**
   * The Pipeline's own filters, which are multi-select.
   *
   * These used to be applied in the browser over every deal the organization
   * had ever had — 1,476 of them in a two-year book, a megabyte of HTML, on a
   * phone, to show the thirty that were yours. They are a WHERE clause now.
   */
  stages?: SalesStage[];
  cityIds?: string[];
  ownerIds?: string[];
  vehicleTypeIds?: string[];
  /** 1t / 1_7t / hcv — every vehicle type filed under those categories. */
  vehicleCategories?: string[];
  /**
   * Customer, deal or city, matched in SQL.
   *
   * Search has to run over the whole table rather than over whatever the page
   * happened to load, or the row cap below would quietly hide deals from the
   * one feature whose job is to find them.
   */
  search?: string;
  /**
   * Only open deals with no note or stage change for this many days — the
   * Pipeline's "Needs update" switch. The caller passes the admin's number.
   */
  staleAfterDays?: number;
  /** A backstop, so no single screen can ever be unbounded. */
  limit?: number;
};

function filterConditions(
  organizationId: string,
  currentUserId: string,
  f: OpportunityFilters,
) {
  const where = [eq(opportunities.organizationId, organizationId)];
  if (f.accountId) where.push(eq(opportunities.accountId, f.accountId));
  if (f.cityId) where.push(eq(opportunities.cityId, f.cityId));
  if (f.vehicleTypeId) where.push(eq(opportunities.vehicleTypeId, f.vehicleTypeId));
  if (f.stage) where.push(eq(opportunities.stage, f.stage));
  if (f.ownerUserId) where.push(eq(opportunities.ownerUserId, f.ownerUserId));
  if (f.mineOnly) where.push(eq(opportunities.ownerUserId, currentUserId));
  if (f.from) where.push(gte(opportunities.expectedCloseDate, f.from));
  if (f.to) where.push(lte(opportunities.expectedCloseDate, f.to));
  // An empty list means "all of them", so a filter only ever narrows —
  // the same rule the browser used to apply, moved to where the rows are.
  if (f.stages?.length) where.push(inArray(opportunities.stage, f.stages));
  if (f.cityIds?.length) where.push(inArray(opportunities.cityId, f.cityIds));
  if (f.ownerIds?.length) {
    where.push(inArray(opportunities.ownerUserId, f.ownerIds));
  }
  if (f.vehicleTypeIds?.length) {
    where.push(inArray(opportunities.vehicleTypeId, f.vehicleTypeIds));
  }
  const categories = (f.vehicleCategories ?? []).filter(isVehicleCategory);
  if (categories.length) {
    where.push(
      inArray(
        opportunities.vehicleTypeId,
        db
          .select({ id: vehicleTypes.id })
          .from(vehicleTypes)
          .where(inArray(vehicleTypes.category, categories)),
      ),
    );
  }
  if (f.staleAfterDays) {
    where.push(inArray(opportunities.stage, OPEN_STAGES));
    where.push(sql`${daysSinceActivitySql} >= ${f.staleAfterDays}`);
  }
  const q = f.search?.trim();
  if (q) {
    // `%` and `_` are wildcards in LIKE, so a customer called "50_50" would
    // otherwise match far more than itself.
    const term = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    where.push(
      or(
        ilike(accounts.name, term),
        ilike(opportunities.name, term),
        ilike(cities.name, term),
      )!,
    );
  }
  return where;
}

/**
 * The `isCovered` rule from lib/agreements.ts, in SQL, for a row of
 * `opportunities`.
 *
 * The table names are spelled out on purpose. Drizzle renders a column inside
 * a `sql` template unqualified, and inside this subquery a bare "id" would
 * resolve to the agreement's own id — comparing a row to itself, silently
 * (HANDOFF § 6).
 */
export const hasAgreementSql = sql<boolean>`exists (
  select 1 from "agreements"
  where "agreements"."account_id" = "opportunities"."account_id"
    and (
      "agreements"."opportunity_id" is null
      or "agreements"."opportunity_id" = "opportunities"."id"
      or "agreements"."opportunity_id" = "opportunities"."parent_opportunity_id"
    )
)`;

const cardColumns = {
  id: opportunities.id,
  name: opportunities.name,
  accountName: accounts.name,
  stage: opportunities.stage,
  city: cities.name,
  cityId: opportunities.cityId,
  vehicleType: vehicleTypes.name,
  vehicleTypeId: opportunities.vehicleTypeId,
  fleetSize: opportunities.fleetSize,
  price: opportunities.price,
  driverType: opportunities.driverType,
  chargingScope: opportunities.chargingScope,
  costPerVehicle: opportunities.costPerVehicle,
  totalCost: opportunities.totalCost,
  totalRevenue: opportunities.totalRevenue,
  grossMargin: opportunities.grossMargin,
  marginPct: opportunities.marginPct,
  parentOpportunityId: opportunities.parentOpportunityId,
  expectedCloseDate: opportunities.expectedCloseDate,
  deploymentDate: opportunities.deploymentDate,
  vehiclesDeployed: opportunities.vehiclesDeployed,
  updatedAt: opportunities.updatedAt,
  ownerName: users.name,
  ownerId: opportunities.ownerUserId,
  hasAgreement: hasAgreementSql,
  daysSinceUpdate: daysSinceActivitySql,
};

export async function listOpportunities(
  filters: OpportunityFilters = {},
): Promise<OpportunityCard[]> {
  const [session, settings] = await Promise.all([requireSession(), getOrgSettings()]);
  const rows = await db
    .select(cardColumns)
    .from(opportunities)
    .innerJoin(accounts, eq(accounts.id, opportunities.accountId))
    .innerJoin(users, eq(users.id, opportunities.ownerUserId))
    .leftJoin(cities, eq(cities.id, opportunities.cityId))
    .leftJoin(vehicleTypes, eq(vehicleTypes.id, opportunities.vehicleTypeId))
    .where(and(...filterConditions(session.organizationId, session.userId, filters)))
    .orderBy(asc(opportunities.expectedCloseDate), desc(opportunities.updatedAt))
    .limit(filters.limit ?? 5000);

  return rows.map((r) => toCard(r, settings.staleAfterDays));
}

/** How many deals match, without fetching them — the "Needs update" count. */
export async function countOpportunities(filters: OpportunityFilters = {}) {
  const session = await requireSession();
  const [row] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(opportunities)
    .innerJoin(accounts, eq(accounts.id, opportunities.accountId))
    .leftJoin(cities, eq(cities.id, opportunities.cityId))
    .where(and(...filterConditions(session.organizationId, session.userId, filters)));
  return Number(row?.count ?? 0);
}

/** numeric(7,2) arrives as a string; every screen wants a number. */
function toCard<T extends Omit<OpportunityCard, "value" | "marginPct" | "needsUpdate"> & {
  marginPct: string | number | null;
}>(r: T, staleAfterDays: number) {
  const daysSinceUpdate = Number(r.daysSinceUpdate);
  return {
    ...r,
    daysSinceUpdate,
    needsUpdate:
      (OPEN_STAGES as string[]).includes(r.stage) && daysSinceUpdate >= staleAfterDays,
    // Postgres answers "t"/"f" through some drivers; every screen wants a boolean.
    hasAgreement: r.hasAgreement === true || (r.hasAgreement as unknown) === "t",
    marginPct: r.marginPct === null ? null : Number(r.marginPct),
    value: (r.price ?? 0) * r.fleetSize,
  };
}

/**
 * One deal and everything its page shows.
 *
 * The deal, its activity and its expansions only need the id, so they are
 * asked for together — each query is its own round trip to Neon, and these
 * used to go one after another. Only the parent waits, because its id is on
 * the deal row. The activity is read before the organization check has
 * passed, but it is thrown away unless the deal turns out to be this
 * organization's.
 */
export async function getOpportunity(id: string) {
  const session = await requireSession();
  const [[row], events, expansions] = await Promise.all([
    db
      .select({
        opp: opportunities,
        accountName: accounts.name,
        city: cities.name,
        vehicleType: vehicleTypes.name,
        ownerName: users.name,
        lostReason: lostReasons.label,
        hasAgreement: hasAgreementSql,
      })
      .from(opportunities)
      .innerJoin(accounts, eq(accounts.id, opportunities.accountId))
      .innerJoin(users, eq(users.id, opportunities.ownerUserId))
      .leftJoin(cities, eq(cities.id, opportunities.cityId))
      .leftJoin(vehicleTypes, eq(vehicleTypes.id, opportunities.vehicleTypeId))
      .leftJoin(lostReasons, eq(lostReasons.id, opportunities.lostReasonId))
      .where(
        and(
          eq(opportunities.id, id),
          eq(opportunities.organizationId, session.organizationId),
        ),
      ),
    db
      .select({
        id: opportunityEvents.id,
        kind: opportunityEvents.kind,
        fromStage: opportunityEvents.fromStage,
        toStage: opportunityEvents.toStage,
        body: opportunityEvents.body,
        createdAt: opportunityEvents.createdAt,
        userName: users.name,
      })
      .from(opportunityEvents)
      .leftJoin(users, eq(users.id, opportunityEvents.userId))
      .where(eq(opportunityEvents.opportunityId, id))
      .orderBy(desc(opportunityEvents.createdAt))
      .limit(50),
    // What has grown out of this deal.
    db
      .select({
        id: opportunities.id,
        name: opportunities.name,
        stage: opportunities.stage,
        fleetSize: opportunities.fleetSize,
        price: opportunities.price,
        expectedCloseDate: opportunities.expectedCloseDate,
      })
      .from(opportunities)
      .where(
        and(
          eq(opportunities.parentOpportunityId, id),
          eq(opportunities.organizationId, session.organizationId),
        ),
      )
      .orderBy(desc(opportunities.createdAt)),
  ]);
  if (!row) return null;

  // What this deal grew out of.
  const parentAlias = alias(opportunities, "parent");
  const [parent] = row.opp.parentOpportunityId
    ? await db
        .select({
          id: parentAlias.id,
          name: parentAlias.name,
          stage: parentAlias.stage,
          fleetSize: parentAlias.fleetSize,
          closedAt: parentAlias.closedAt,
        })
        .from(parentAlias)
        .where(
          and(
            eq(parentAlias.id, row.opp.parentOpportunityId),
            eq(parentAlias.organizationId, session.organizationId),
          ),
        )
    : [];

  return { ...row, events, parent: parent ?? null, expansions };
}

/* ------------------------------------------------------------- master data */

/** This organization's own settings — today, the stale-deal threshold. */
export const getOrgSettings = cache(async () => {
  const session = await requireSession();
  const [row] = await db
    .select({ staleAfterDays: organizations.staleAfterDays })
    .from(organizations)
    .where(eq(organizations.id, session.organizationId));
  return { staleAfterDays: row?.staleAfterDays ?? STALE_DAYS_DEFAULT };
});

export const getMasterData = cache(async () => {
  const session = await requireSession();
  const org = session.organizationId;
  const [cityRows, vehicleRows, reasonRows, userRows] = await Promise.all([
      db
        .select()
        .from(cities)
        .where(and(eq(cities.organizationId, org), eq(cities.isActive, true)))
        .orderBy(asc(cities.sortOrder), asc(cities.name)),
      db
        .select()
        .from(vehicleTypes)
        .where(
          and(eq(vehicleTypes.organizationId, org), eq(vehicleTypes.isActive, true)),
        )
        .orderBy(asc(vehicleTypes.sortOrder), asc(vehicleTypes.name)),
      db
        .select()
        .from(lostReasons)
        .where(
          and(eq(lostReasons.organizationId, org), eq(lostReasons.isActive, true)),
        )
        .orderBy(asc(lostReasons.sortOrder), asc(lostReasons.label)),
      db
        .select({ id: users.id, name: users.name, role: users.role })
        .from(users)
        .where(and(eq(users.organizationId, org), eq(users.isActive, true)))
        .orderBy(asc(users.name)),
    ]);

  return {
    cities: cityRows,
    vehicleTypes: vehicleRows,
    lostReasons: reasonRows,
    users: userRows,
  };
});

/**
 * Everything the Add deal sheet needs, including the customer list.
 *
 * Separate from `getMasterData()` because the account list is read by exactly
 * one control — the customer datalist — and it used to be fetched, serialised
 * and shipped inside the app shell on every single page view, whether or not
 * anybody opened the sheet. It grows with the business; the pages that never
 * show it should not carry it.
 */
export type QuickAddData = Awaited<ReturnType<typeof getMasterData>> & {
  accounts: { id: string; name: string }[];
};

export const getQuickAddData = cache(async (): Promise<QuickAddData> => {
  const session = await requireSession();
  const [master, accountRows] = await Promise.all([
    getMasterData(),
    db
      .select({ id: accounts.id, name: accounts.name })
      .from(accounts)
      .where(eq(accounts.organizationId, session.organizationId))
      .orderBy(asc(accounts.name)),
  ]);
  return { ...master, accounts: accountRows };
});

/**
 * The defaults table, whole. It is a handful of rows — one per vehicle type
 * for lease, two for the driver, a small grid for charging — so it is read in
 * one go and matched in memory rather than queried per cost line.
 */
export const getCostDefaults = cache(async (): Promise<CostDefault[]> => {
  const session = await requireSession();
  const rows = await db
    .select({
      costKey: costDefaults.costKey,
      vehicleTypeId: costDefaults.vehicleTypeId,
      chargingScope: costDefaults.chargingScope,
      operatingDays: costDefaults.operatingDays,
      amount: costDefaults.amount,
    })
    .from(costDefaults)
    .where(eq(costDefaults.organizationId, session.organizationId));
  return rows;
});

export const getStageProbabilities = cache(async (): Promise<
  Record<SalesStage, number>
> => {
  const session = await requireSession();
  const rows = await db
    .select()
    .from(stageProbabilities)
    .where(eq(stageProbabilities.organizationId, session.organizationId));
  const map = { ...DEFAULT_STAGE_PROBABILITY };
  for (const r of rows) map[r.stage] = r.probability;
  return map;
});

/* ----------------------------------------------------------------- metrics */

export type DashboardData = Awaited<ReturnType<typeof getDashboard>>;

/**
 * The dashboard, added up by Postgres.
 *
 * Two grouped queries — one row per stage, and one per owner × city × vehicle
 * type for the open pipeline — instead of every deal the organization has ever
 * had. `summarizeDashboard` turns those rows into the tiles and bars.
 *
 * `period` narrows the decided deals (won and lost) to those closed since it
 * began. The open pipeline is never narrowed: it is what is on the table now.
 */
export async function getDashboard(
  filters: OpportunityFilters = {},
  period: DashboardPeriod = "all",
) {
  const session = await requireSession();
  const where = filterConditions(session.organizationId, session.userId, filters);
  const since = periodStart(period);
  if (since) {
    where.push(
      or(
        inArray(opportunities.stage, OPEN_STAGES),
        gte(opportunities.closedAt, since),
      )!,
    );
  }

  const value = sql`coalesce(${opportunities.price}, 0) * ${opportunities.fleetSize}`;
  const total = (expr: ReturnType<typeof sql>) =>
    sql<number>`coalesce(sum(${expr}), 0)::float8`;

  const [stageRows, groupRows, probabilities] = await Promise.all([
    db
      .select({
        stage: opportunities.stage,
        count: sql<number>`count(*)::int`,
        fleet: total(sql`${opportunities.fleetSize}`),
        value: total(value),
        // A zero revenue is read as unrecorded, the way the tile always has.
        wonValue: total(
          sql`coalesce(nullif(${opportunities.totalRevenue}, 0), ${value})`,
        ),
        revenue: total(sql`${opportunities.totalRevenue}`),
        margin: total(sql`${opportunities.grossMargin}`),
      })
      .from(opportunities)
      .where(and(...where))
      .groupBy(opportunities.stage),
    db
      .select({
        owner: users.name,
        city: cities.name,
        vehicleType: vehicleTypes.name,
        fleet: total(sql`${opportunities.fleetSize}`),
        value: total(value),
      })
      .from(opportunities)
      .innerJoin(users, eq(users.id, opportunities.ownerUserId))
      .leftJoin(cities, eq(cities.id, opportunities.cityId))
      .leftJoin(vehicleTypes, eq(vehicleTypes.id, opportunities.vehicleTypeId))
      .where(and(...where, inArray(opportunities.stage, OPEN_STAGES)))
      .groupBy(users.name, cities.name, vehicleTypes.name),
    getStageProbabilities(),
  ]);

  return summarizeDashboard(
    stageRows.map((r) => ({
      stage: r.stage,
      count: Number(r.count),
      fleet: Number(r.fleet),
      value: Number(r.value),
      wonValue: Number(r.wonValue),
      revenue: Number(r.revenue),
      margin: Number(r.margin),
    })),
    groupRows.map((r) => ({
      owner: r.owner,
      city: r.city,
      vehicleType: r.vehicleType,
      fleet: Number(r.fleet),
      value: Number(r.value),
    })),
    probabilities,
  );
}

/* --------------------------------------------------------------- record IDs */

/**
 * The Lead ID behind a deal and the Deal ID it grew out of, for exports.
 * Table names are spelt out on purpose: Drizzle renders a column inside a
 * `sql` template unqualified, which inside a subquery would compare the inner
 * table with itself (HANDOFF § 6). Only valid in a query FROM opportunities.
 */
export const sourceLeadRefSql = sql<number | null>`(select min(l.ref) from leads l where l.opportunity_id = "opportunities"."id")`;
export const parentDealRefSql = sql<number | null>`(select p.ref from opportunities p where p.id = "opportunities"."parent_opportunity_id")`;

/* ------------------------------------------------------------- deployments */

export type Deployment = {
  id: string;
  accountName: string;
  city: string | null;
  cityId: string | null;
  vehicleType: string | null;
  vehicleTypeId: string | null;
  /** 1t / 1_7t / hcv, from the vehicle type. */
  vehicleCategory: string | null;
  fleetSize: number;
  vehiclesDeployed: number;
  /** Sold but never going out, with a reason in the deployment log. */
  vehiclesDropped: number;
  /** Deal ID number (D-0045), and the lead / parent deal behind it. */
  ref: number;
  leadRef: number | null;
  parentRef: number | null;
  /** Null only for a won deal that predates the deployment date column. */
  deploymentDate: string | null;
  ownerName: string;
  isRepeat: boolean;
  /**
   * True while the deal is only at Contracting — verbally agreed, paperwork
   * in flight, and not yet won.
   *
   * Ops sees these so a hub can plan weeks ahead instead of learning about a
   * fleet the day it is sold. They are NOT a commitment: nothing is owed
   * until the deal is won, and the board marks them so nobody loads trucks
   * against a signature that has not arrived.
   */
  isExpected: boolean;
};

/**
 * The operations queue: won deals and what is still owed on them.
 *
 * Only `closed_won`, which covers repeat deployments too — an expansion is a
 * won deal, so it needs no special case here.
 *
 * Deliberately carries no money. Ops plan trucks, and the role is not allowed
 * near a margin; leaving the columns out of the query means a mistake in the
 * page cannot leak one.
 */
export async function listDeployments(): Promise<Deployment[]> {
  const session = await requireSession();
  const rows = await db
    .select({
      id: opportunities.id,
      accountName: accounts.name,
      city: cities.name,
      cityId: opportunities.cityId,
      vehicleType: vehicleTypes.name,
      vehicleTypeId: opportunities.vehicleTypeId,
      vehicleCategory: vehicleTypes.category,
      fleetSize: opportunities.fleetSize,
      vehiclesDeployed: opportunities.vehiclesDeployed,
      vehiclesDropped: opportunities.vehiclesDropped,
      ref: opportunities.ref,
      leadRef: sourceLeadRefSql,
      parentRef: parentDealRefSql,
      deploymentDate: opportunities.deploymentDate,
      ownerName: users.name,
      parentOpportunityId: opportunities.parentOpportunityId,
      stage: opportunities.stage,
    })
    .from(opportunities)
    .innerJoin(accounts, eq(accounts.id, opportunities.accountId))
    .innerJoin(users, eq(users.id, opportunities.ownerUserId))
    .leftJoin(cities, eq(cities.id, opportunities.cityId))
    .leftJoin(vehicleTypes, eq(vehicleTypes.id, opportunities.vehicleTypeId))
    .where(
      and(
        eq(opportunities.organizationId, session.organizationId),
        // Won work, plus Contracting deals that have pencilled in a date.
        // A Contracting deal with no date has nothing to tell ops, so it is
        // not here — it would be a row with an empty column where the whole
        // point is the column.
        or(
          eq(opportunities.stage, "closed_won"),
          and(
            eq(opportunities.stage, "contracting"),
            isNotNull(opportunities.deploymentDate),
          ),
        )!,
        // Everything still owed, however old, plus recently finished work so
        // "did we do that one" still has an answer. Without the second half
        // this grows forever: every deployment the company has ever made was
        // being sent to a phone, oldest first.
        or(
          sql`${opportunities.vehiclesDeployed} + ${opportunities.vehiclesDropped} < ${opportunities.fleetSize}`,
          gte(
            opportunities.deploymentDate,
            sql`(current_date - interval '90 days')`,
          ),
        ),
      ),
    )
    // Soonest first; a won deal with no date yet sorts last rather than
    // pretending to be urgent.
    .orderBy(asc(opportunities.deploymentDate), asc(accounts.name))
    // Outstanding work is unbounded only by how much is owed; finished
    // deployments are unbounded by TIME, and every one of them was being sent
    // to a phone forever. The page keeps showing recent ones so "did we do
    // that" still has an answer.
    .limit(600);

  return rows.map(({ parentOpportunityId, stage, ...r }) => ({
    ...r,
    isRepeat: parentOpportunityId !== null,
    isExpected: stage === "contracting",
  }));
}

/* ---------------------------------------------------------------- forecast */

export type ForecastCell = { fleet: number; value: number; count: number };

export async function getForecast(
  months: string[],
  filters: OpportunityFilters = {},
) {
  const session = await requireSession();
  const stages: SalesStage[] = filters.stage
    ? [filters.stage]
    : (OPEN_STAGES as SalesStage[]);

  const monthExpr = sql<string>`to_char(${opportunities.expectedCloseDate}, 'YYYY-MM')`;
  const where = [
    ...filterConditions(session.organizationId, session.userId, {
      ...filters,
      stage: undefined,
      // Everything before the window too: those are the Overdue column.
      from: undefined,
    }),
    inArray(opportunities.stage, stages),
  ];

  const [rows, [undated]] = await Promise.all([
    db
      .select({
        cityId: opportunities.cityId,
        city: cities.name,
        month: monthExpr.as("month"),
        fleet: sql<number>`sum(${opportunities.fleetSize})::int`,
        value: sql<number>`sum(coalesce(${opportunities.price}, 0) * ${opportunities.fleetSize})::int`,
        count: sql<number>`count(*)::int`,
      })
      .from(opportunities)
      .leftJoin(cities, eq(cities.id, opportunities.cityId))
      .where(and(...where, sql`${opportunities.expectedCloseDate} is not null`))
      .groupBy(opportunities.cityId, cities.name, monthExpr),
    // Open deals nobody has given a closing month. They have no column, and
    // leaving them out without a word made the forecast look complete.
    db
      .select({ count: sql<number>`count(*)::int` })
      .from(opportunities)
      .leftJoin(cities, eq(cities.id, opportunities.cityId))
      .where(
        and(
          ...filterConditions(session.organizationId, session.userId, {
            ...filters,
            stage: undefined,
            from: undefined,
            to: undefined,
          }),
          inArray(opportunities.stage, stages),
          sql`${opportunities.expectedCloseDate} is null`,
        ),
      ),
  ]);

  const grid = new Map<string, ForecastCell>();
  const cityOrder = new Map<string, { id: string | null; name: string }>();
  let anyOverdue = false;
  for (const r of rows) {
    const column = forecastColumn(r.month, months);
    if (!column) continue;
    if (column === OVERDUE) anyOverdue = true;
    const key = r.cityId ?? "none";
    cityOrder.set(key, { id: r.cityId, name: r.city ?? "No city" });
    const cell = grid.get(`${key}|${column}`) ?? { fleet: 0, value: 0, count: 0 };
    cell.fleet += Number(r.fleet);
    cell.value += Number(r.value);
    cell.count += Number(r.count);
    grid.set(`${key}|${column}`, cell);
  }

  // The Overdue column appears only when something is in it.
  const columns = anyOverdue ? [OVERDUE, ...months] : months;

  const cityRows = [...cityOrder.entries()]
    .map(([key, meta]) => {
      const cells = columns.map(
        (m) => grid.get(`${key}|${m}`) ?? { fleet: 0, value: 0, count: 0 },
      );
      return {
        key,
        cityId: meta.id,
        city: meta.name,
        cells,
        total: cells.reduce(
          (acc, c) => ({
            fleet: acc.fleet + c.fleet,
            value: acc.value + c.value,
            count: acc.count + c.count,
          }),
          { fleet: 0, value: 0, count: 0 },
        ),
      };
    })
    .filter((r) => r.total.count > 0)
    .sort((a, b) => b.total.fleet - a.total.fleet);

  const monthTotals = columns.map((_, i) =>
    cityRows.reduce(
      (acc, r) => ({
        fleet: acc.fleet + r.cells[i]!.fleet,
        value: acc.value + r.cells[i]!.value,
        count: acc.count + r.cells[i]!.count,
      }),
      { fleet: 0, value: 0, count: 0 },
    ),
  );

  return {
    months: columns,
    rows: cityRows,
    monthTotals,
    undated: Number(undated?.count ?? 0),
  };
}

/**
 * The deals behind the forecast grid, one row each, for the CSV export.
 *
 * The same filters and the same window as `getForecast`: open deals closing up
 * to the window's last month, including every slipped one (the Overdue
 * column). Open deals with no closing month are included too — they are in no
 * column, and the export is where somebody goes to chase them.
 */
export async function listForecastDeals(
  months: string[],
  filters: OpportunityFilters = {},
) {
  const session = await requireSession();
  const stages = filters.stages?.length
    ? filters.stages.filter((s) => OPEN_STAGES.includes(s))
    : (OPEN_STAGES as SalesStage[]);
  const last = months[months.length - 1]!;
  const [y, m] = last.split("-").map(Number);
  const to = new Date(Date.UTC(y!, m!, 0)).toISOString().slice(0, 10);

  const rows = await db
    .select({
      ref: opportunities.ref,
      leadRef: sourceLeadRefSql,
      accountName: accounts.name,
      name: opportunities.name,
      stage: opportunities.stage,
      city: cities.name,
      vehicleType: vehicleTypes.name,
      fleetSize: opportunities.fleetSize,
      price: opportunities.price,
      expectedCloseDate: opportunities.expectedCloseDate,
      ownerName: users.name,
    })
    .from(opportunities)
    .innerJoin(accounts, eq(accounts.id, opportunities.accountId))
    .innerJoin(users, eq(users.id, opportunities.ownerUserId))
    .leftJoin(cities, eq(cities.id, opportunities.cityId))
    .leftJoin(vehicleTypes, eq(vehicleTypes.id, opportunities.vehicleTypeId))
    .where(
      and(
        ...filterConditions(session.organizationId, session.userId, {
          ...filters,
          stage: undefined,
          stages: undefined,
          from: undefined,
          to: undefined,
        }),
        inArray(opportunities.stage, stages.length ? stages : OPEN_STAGES),
        or(
          lte(opportunities.expectedCloseDate, to),
          isNull(opportunities.expectedCloseDate),
        )!,
      ),
    )
    .orderBy(
      sql`${opportunities.expectedCloseDate} asc nulls last`,
      asc(cities.name),
      asc(accounts.name),
    )
    .limit(5000);

  return rows.map((r) => ({
    ...r,
    column: r.expectedCloseDate
      ? forecastColumn(r.expectedCloseDate.slice(0, 7), months)
      : null,
  }));
}

/** Drill-down: one city + one month, grouped by vehicle type. */
export async function getForecastDrilldown(
  cityId: string | null,
  month: string,
  filters: OpportunityFilters = {},
) {
  let from: string | undefined;
  let to: string;
  if (month === OVERDUE) {
    // Every closing date before this month — however long ago it slipped.
    from = undefined;
    to = dayBefore(todayInIndia().slice(0, 7));
  } else {
    from = `${month}-01`;
    const [y, m] = month.split("-").map(Number);
    to = new Date(Date.UTC(y!, m!, 0)).toISOString().slice(0, 10);
  }

  const opps = await listOpportunities({
    ...filters,
    cityId: cityId ?? undefined,
    from,
    to,
  });
  const open = opps.filter((o) =>
    filters.stage ? o.stage === filters.stage : OPEN_STAGES.includes(o.stage),
  );

  const groups = new Map<
    string,
    { vehicleType: string; fleet: number; value: number; items: OpportunityCard[] }
  >();
  for (const o of open) {
    const key = o.vehicleType ?? "Unspecified";
    const g = groups.get(key) ?? { vehicleType: key, fleet: 0, value: 0, items: [] };
    g.fleet += o.fleetSize;
    g.value += o.value;
    g.items.push(o);
    groups.set(key, g);
  }

  return [...groups.values()].sort((a, b) => b.fleet - a.fleet);
}

/* -------------------------------------------------------------- won history */

export type WinCell = { deals: number; fleet: number; value: number };

/**
 * Historic wins: who closed how much, in which month.
 *
 * Keyed on closed_at — the month the deal was actually won — not the expected
 * closing date it carried while it was open, which is a forecast and often
 * wrong by the time it lands.
 */
export async function getWins(months: string[], filters: OpportunityFilters = {}) {
  const session = await requireSession();
  const monthExpr = sql<string>`to_char(${opportunities.closedAt}, 'YYYY-MM')`;

  const rows = await db
    .select({
      ownerId: opportunities.ownerUserId,
      owner: users.name,
      month: monthExpr.as("month"),
      deals: sql<number>`count(*)::int`,
      fleet: sql<number>`sum(${opportunities.fleetSize})::int`,
      value: sql<number>`sum(coalesce(${opportunities.revenue}, ${opportunities.price}, 0) * ${opportunities.fleetSize})::int`,
    })
    .from(opportunities)
    .innerJoin(users, eq(users.id, opportunities.ownerUserId))
    .where(
      and(
        ...filterConditions(session.organizationId, session.userId, {
          ...filters,
          stage: undefined,
          from: undefined,
          to: undefined,
        }),
        eq(opportunities.stage, "closed_won"),
        sql`${opportunities.closedAt} is not null`,
      ),
    )
    .groupBy(opportunities.ownerUserId, users.name, monthExpr);

  const owners = new Map<string, string>();
  const grid = new Map<string, WinCell>();
  for (const r of rows) {
    owners.set(r.ownerId, r.owner);
    grid.set(`${r.ownerId}|${r.month}`, {
      deals: Number(r.deals),
      fleet: Number(r.fleet),
      value: Number(r.value),
    });
  }

  const ownerRows = [...owners.entries()]
    .map(([ownerId, owner]) => {
      const cells = months.map(
        (m) => grid.get(`${ownerId}|${m}`) ?? { deals: 0, fleet: 0, value: 0 },
      );
      return {
        key: ownerId,
        ownerId,
        owner,
        cells,
        total: cells.reduce(
          (a, c) => ({
            deals: a.deals + c.deals,
            fleet: a.fleet + c.fleet,
            value: a.value + c.value,
          }),
          { deals: 0, fleet: 0, value: 0 },
        ),
      };
    })
    .filter((r) => r.total.deals > 0)
    .sort((a, b) => b.total.deals - a.total.deals);

  const monthTotals = months.map((_, i) =>
    ownerRows.reduce(
      (a, r) => ({
        deals: a.deals + r.cells[i]!.deals,
        fleet: a.fleet + r.cells[i]!.fleet,
        value: a.value + r.cells[i]!.value,
      }),
      { deals: 0, fleet: 0, value: 0 },
    ),
  );

  return { months, rows: ownerRows, monthTotals };
}

/** The accounts one owner closed in one month. */
export async function getWinsDrilldown(ownerId: string, month: string) {
  const session = await requireSession();
  const rows = await db
    .select({
      id: opportunities.id,
      name: opportunities.name,
      accountName: accounts.name,
      city: cities.name,
      vehicleType: vehicleTypes.name,
      fleetSize: opportunities.fleetSize,
      revenue: opportunities.totalRevenue,
      margin: opportunities.grossMargin,
      closedAt: opportunities.closedAt,
    })
    .from(opportunities)
    .innerJoin(accounts, eq(accounts.id, opportunities.accountId))
    .leftJoin(cities, eq(cities.id, opportunities.cityId))
    .leftJoin(vehicleTypes, eq(vehicleTypes.id, opportunities.vehicleTypeId))
    .where(
      and(
        eq(opportunities.organizationId, session.organizationId),
        eq(opportunities.ownerUserId, ownerId),
        eq(opportunities.stage, "closed_won"),
        sql`to_char(${opportunities.closedAt}, 'YYYY-MM') = ${month}`,
      ),
    )
    .orderBy(desc(opportunities.closedAt));
  return rows;
}

/* -------------------------------------------------------------------- leads */

export type LeadRow = {
  id: string;
  /** Lead ID number (L-0012), and the Deal ID number it became, if any. */
  ref: number;
  dealRef: number | null;
  enquiryDate: string;
  companyName: string;
  typeOfGoods: string | null;
  vehicleRequirement: number | null;
  callingCity: string | null;
  vehicleType: string | null;
  callerName: string | null;
  designation: string | null;
  mobile: string | null;
  email: string | null;
  foundOn: string | null;
  /** "desk" or "website" — how the lead reached the CRM. */
  source: string;
  status: LeadStatus;
  remarks: string | null;
  notQualifiedReason: string | null;
  opportunityId: string | null;
  actionedBy: string | null;
  actionedAt: Date | null;
  /** The deal owner it is for; null while nobody has it. */
  assignedToUserId: string | null;
  assignedTo: string | null;
  assignedAt: Date | null;
  createdBy: string | null;
  /** When the enquiry was written down — not the day it came in. */
  createdAt: Date;
  /** When it became a deal. */
  convertedAt: Date | null;
  /**
   * The stage of the deal it became. This is what turns "converted" into
   * "won": a conversion rate that stops at the deal being raised says nothing
   * about whether the inbound is any good.
   */
  dealStage: SalesStage | null;
};

/**
 * Every enquiry, newest first, with the names of the people either side of it.
 *
 * Unfiltered on purpose: the desk is small and a lead nobody has picked up is
 * exactly what this screen exists to show. Narrowing happens in the browser,
 * over a list that is counted in hundreds rather than thousands.
 */
export async function listLeads(): Promise<LeadRow[]> {
  const session = await requireSession();
  const actioner = alias(users, "actioner");
  const creator = alias(users, "creator");
  const assignee = alias(users, "assignee");

  return db
    .select({
      id: leads.id,
      ref: leads.ref,
      dealRef: opportunities.ref,
      enquiryDate: leads.enquiryDate,
      companyName: leads.companyName,
      typeOfGoods: leads.typeOfGoods,
      vehicleRequirement: leads.vehicleRequirement,
      callingCity: leads.callingCity,
      vehicleType: leads.vehicleType,
      callerName: leads.callerName,
      designation: leads.designation,
      mobile: leads.mobile,
      email: leads.email,
      foundOn: leads.foundOn,
      source: leads.source,
      status: leads.status,
      remarks: leads.remarks,
      notQualifiedReason: leads.notQualifiedReason,
      opportunityId: leads.opportunityId,
      actionedBy: actioner.name,
      actionedAt: leads.actionedAt,
      assignedToUserId: leads.assignedToUserId,
      assignedTo: assignee.name,
      assignedAt: leads.assignedAt,
      createdBy: creator.name,
      createdAt: leads.createdAt,
      convertedAt: leads.convertedAt,
      dealStage: opportunities.stage,
    })
    .from(leads)
    .leftJoin(actioner, eq(actioner.id, leads.actionedByUserId))
    .leftJoin(creator, eq(creator.id, leads.createdByUserId))
    .leftJoin(assignee, eq(assignee.id, leads.assignedToUserId))
    // Left, not inner: most leads never became a deal, and those are the rows
    // the funnel is mostly about.
    .leftJoin(opportunities, eq(opportunities.id, leads.opportunityId))
    .where(eq(leads.organizationId, session.organizationId))
    .orderBy(desc(leads.enquiryDate), desc(leads.createdAt));
}

/**
 * Leads assigned to this person that nobody has rung yet — the number on
 * their Leads tab. Asked on every page a deal owner opens, so it is one
 * indexed count (`leads_org_assignee_idx`) and nothing else.
 */
export const countLeadsAwaitingMe = cache(async (): Promise<number> => {
  const session = await requireSession();
  if (session.role !== "admin" && session.role !== "sales") return 0;
  const [row] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(leads)
    .where(
      and(
        eq(leads.organizationId, session.organizationId),
        eq(leads.assignedToUserId, session.userId),
        eq(leads.status, "new"),
      ),
    );
  return row?.n ?? 0;
});

/* ---------------------------------------------------------------- customers */

export type CustomerRow = {
  id: string;
  name: string;
  deals: number;
  openDeals: number;
  wonDeals: number;
  /** Vehicles on won deals, and how many of them are on the road. */
  wonVehicles: number;
  onRoad: number;
  /** Won deals' monthly revenue: price x fleet, the Pipeline's own figure. */
  monthlyRevenue: number;
  /** Open deals' monthly value, unweighted. */
  openValue: number;
  agreements: number;
  /** Won deals with no signed agreement behind them. */
  uncovered: number;
  lastActivity: Date | null;
};

/**
 * Every customer, with the numbers that say what we do with them.
 *
 * One grouped query over deals and one over agreements, not a query per
 * customer. The whole book is a few hundred rows at most, so the search on
 * the page filters what is already there.
 */
export async function listCustomers(): Promise<CustomerRow[]> {
  const session = await requireSession();
  const org = session.organizationId;
  const open = sql.raw(OPEN_STAGES.map((s) => `'${s}'`).join(","));

  const [deals, papers] = await Promise.all([
    db
      .select({
        id: accounts.id,
        name: accounts.name,
        deals: sql<number>`count("opportunities"."id")::int`,
        openDeals: sql<number>`count(*) filter (where "opportunities"."stage" in (${open}))::int`,
        wonDeals: sql<number>`count(*) filter (where "opportunities"."stage" = 'closed_won')::int`,
        wonVehicles: sql<number>`coalesce(sum("opportunities"."fleet_size") filter (where "opportunities"."stage" = 'closed_won'), 0)::int`,
        onRoad: sql<number>`coalesce(sum(least("opportunities"."vehicles_deployed", "opportunities"."fleet_size")) filter (where "opportunities"."stage" = 'closed_won'), 0)::int`,
        monthlyRevenue: sql<number>`coalesce(sum(coalesce("opportunities"."price", 0) * "opportunities"."fleet_size") filter (where "opportunities"."stage" = 'closed_won'), 0)::bigint`,
        openValue: sql<number>`coalesce(sum(coalesce("opportunities"."price", 0) * "opportunities"."fleet_size") filter (where "opportunities"."stage" in (${open})), 0)::bigint`,
        uncovered: sql<number>`count(*) filter (where "opportunities"."stage" = 'closed_won' and not ${hasAgreementSql})::int`,
        lastActivity: sql<Date | null>`max("opportunities"."updated_at")`,
      })
      .from(accounts)
      .leftJoin(opportunities, eq(opportunities.accountId, accounts.id))
      .where(eq(accounts.organizationId, org))
      .groupBy(accounts.id, accounts.name),
    db
      .select({
        accountId: agreements.accountId,
        n: sql<number>`count(*)::int`,
      })
      .from(agreements)
      .where(eq(agreements.organizationId, org))
      .groupBy(agreements.accountId),
  ]);

  const paperCount = new Map(papers.map((p) => [p.accountId, Number(p.n)]));
  return deals
    .map((r) => ({
      ...r,
      deals: Number(r.deals),
      openDeals: Number(r.openDeals),
      wonDeals: Number(r.wonDeals),
      wonVehicles: Number(r.wonVehicles),
      onRoad: Number(r.onRoad),
      monthlyRevenue: Number(r.monthlyRevenue),
      openValue: Number(r.openValue),
      uncovered: Number(r.uncovered),
      lastActivity: r.lastActivity ? new Date(r.lastActivity) : null,
      agreements: paperCount.get(r.id) ?? 0,
    }))
    .sort(
      (a, b) =>
        b.wonVehicles - a.wonVehicles ||
        b.openValue - a.openValue ||
        a.name.localeCompare(b.name),
    );
}

export type AgreementRow = {
  id: string;
  accountId: string;
  accountName: string;
  opportunityId: string | null;
  dealName: string | null;
  type: AgreementType;
  signedOn: string;
  renewalOn: string;
  notes: string | null;
  fileName: string;
  contentType: string | null;
  sizeBytes: number | null;
  uploadedBy: string | null;
  createdAt: Date;
};

/**
 * Agreements, newest signed first — one customer's, or the organization's.
 *
 * Never the blob URL: the file is fetched through /api/agreements/<id>, which
 * checks the role first, so the address has no reason to leave the server.
 */
export async function listAgreements(accountId?: string): Promise<AgreementRow[]> {
  const session = await requireSession();
  return db
    .select({
      id: agreements.id,
      accountId: agreements.accountId,
      accountName: accounts.name,
      opportunityId: agreements.opportunityId,
      dealName: opportunities.name,
      type: agreements.type,
      signedOn: agreements.signedOn,
      renewalOn: agreements.renewalOn,
      notes: agreements.notes,
      fileName: agreements.fileName,
      contentType: agreements.contentType,
      sizeBytes: agreements.sizeBytes,
      uploadedBy: users.name,
      createdAt: agreements.createdAt,
    })
    .from(agreements)
    .innerJoin(accounts, eq(accounts.id, agreements.accountId))
    .leftJoin(opportunities, eq(opportunities.id, agreements.opportunityId))
    .leftJoin(users, eq(users.id, agreements.uploadedByUserId))
    .where(
      and(
        eq(agreements.organizationId, session.organizationId),
        accountId ? eq(agreements.accountId, accountId) : undefined,
      ),
    )
    .orderBy(desc(agreements.signedOn), desc(agreements.createdAt));
}

/**
 * One customer: the account, every deal, every agreement, and the people we
 * have spoken to there (from the leads that became its deals — a deal has no
 * contact fields of its own).
 */
export async function getCustomer(id: string) {
  const session = await requireSession();
  const [account] = await db
    .select({
      id: accounts.id,
      name: accounts.name,
      createdAt: accounts.createdAt,
      isStrategic: accounts.isStrategic,
      /**
       * How many meetings are logged against this customer — read by the page
       * to offer the thread, and to withhold the delete button, since a
       * customer with meetings cannot be deleted (ON DELETE RESTRICT).
       */
      meetings: sql<number>`(select count(*)::int from "meetings" where "meetings"."account_id" = "accounts"."id")`,
    })
    .from(accounts)
    .where(
      and(eq(accounts.id, id), eq(accounts.organizationId, session.organizationId)),
    );
  if (!account) return null;

  const [deals, papers, contacts] = await Promise.all([
    listOpportunities({ accountId: id }),
    listAgreements(id),
    db
      .select({
        id: leads.id,
        callerName: leads.callerName,
        designation: leads.designation,
        mobile: leads.mobile,
        email: leads.email,
        enquiryDate: leads.enquiryDate,
      })
      .from(leads)
      .innerJoin(opportunities, eq(opportunities.id, leads.opportunityId))
      .where(
        and(
          eq(leads.organizationId, session.organizationId),
          eq(opportunities.accountId, id),
        ),
      )
      .orderBy(desc(leads.enquiryDate)),
  ]);

  return { account, deals, agreements: papers, contacts };
}

/* ---------------------------------------------------------- deployment log */

/**
 * Every row of the deployment log, newest first, for the export. Like
 * `listDeployments()` it carries no money, so ops may download it.
 */
export async function listDeploymentLog(filters: {
  cityIds?: string[];
  vehicleTypeIds?: string[];
}) {
  const session = await requireSession();
  return db
    .select({
      ref: deploymentEvents.ref,
      kind: deploymentEvents.kind,
      vehicles: deploymentEvents.vehicles,
      happenedOn: deploymentEvents.happenedOn,
      reason: deploymentEvents.reason,
      note: deploymentEvents.note,
      createdAt: deploymentEvents.createdAt,
      recordedBy: users.name,
      dealRef: opportunities.ref,
      leadRef: sourceLeadRefSql,
      parentRef: parentDealRefSql,
      dealName: opportunities.name,
      accountName: accounts.name,
      city: cities.name,
      vehicleType: vehicleTypes.name,
      fleetSize: opportunities.fleetSize,
    })
    .from(deploymentEvents)
    .innerJoin(opportunities, eq(opportunities.id, deploymentEvents.opportunityId))
    .innerJoin(accounts, eq(accounts.id, opportunities.accountId))
    .leftJoin(users, eq(users.id, deploymentEvents.userId))
    .leftJoin(cities, eq(cities.id, opportunities.cityId))
    .leftJoin(vehicleTypes, eq(vehicleTypes.id, opportunities.vehicleTypeId))
    .where(
      and(
        eq(deploymentEvents.organizationId, session.organizationId),
        filters.cityIds?.length
          ? inArray(opportunities.cityId, filters.cityIds)
          : undefined,
        filters.vehicleTypeIds?.length
          ? inArray(opportunities.vehicleTypeId, filters.vehicleTypeIds)
          : undefined,
      ),
    )
    .orderBy(desc(deploymentEvents.ref))
    .limit(20000);
}
