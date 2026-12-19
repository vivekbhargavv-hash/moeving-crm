import { OPEN_STAGES } from "@/lib/constants";
import { categoryLabel, categoryRank } from "@/lib/vehicle-categories";

/**
 * The leadership demand page's arithmetic (Vivek, Dec 2026).
 *
 * Two views of demand, each grouped by City, Vehicle category or Client, in
 * vehicles or in rupees:
 *
 *   Forecast    open deals by the month they are expected to close, counting
 *               each deal's FULL fleet (not weighted by stage probability).
 *   Deployment  won deals: sold, deployed, still to deploy and dropped, and
 *               what is still to deploy by the month it is due.
 *
 * Rupees are monthly: a vehicle's monthly rent times vehicles. On Deployment
 * the money follows the vehicles in each column — deployed revenue is what the
 * trucks already on the road earn a month.
 *
 * Kept free of React and the database: the page hands in one row per deal and
 * gets back finished grids, so every number on it is tested here.
 */

export type DemandDeal = {
  stage: string;
  cityId: string | null;
  city: string | null;
  category: string | null;
  accountId: string;
  client: string;
  fleetSize: number;
  vehiclesDeployed: number;
  vehiclesDropped: number;
  /** Monthly rent per vehicle, whole rupees. */
  price: number | null;
  expectedCloseDate: string | null;
  deploymentDate: string | null;
};

export type GroupBy = "city" | "category" | "client";
export type Measure = "vehicles" | "revenue";

export const GROUP_LABEL: Record<GroupBy, string> = {
  city: "City",
  category: "Vehicle category",
  client: "Client",
};

export type Cell = { vehicles: number; revenue: number };
const zero = (): Cell => ({ vehicles: 0, revenue: 0 });
const add = (c: Cell, vehicles: number, price: number | null) => {
  c.vehicles += vehicles;
  c.revenue += vehicles * (price ?? 0);
};

export type Column = { key: string; label: string; tone?: "warn" | "muted" };

export type Pivot = {
  columns: Column[];
  rows: { key: string; label: string; cells: Cell[]; total: Cell }[];
  totals: Cell[];
  total: Cell;
};

function groupOf(d: DemandDeal, by: GroupBy): { key: string; label: string; rank: number } {
  if (by === "city") return { key: d.cityId ?? "none", label: d.city ?? "No city", rank: 0 };
  if (by === "client") return { key: d.accountId, label: d.client, rank: 0 };
  return { key: d.category ?? "none", label: categoryLabel(d.category), rank: categoryRank(d.category) };
}

/**
 * Lay deals into a grid. `place` says which columns a deal adds to and with
 * how many vehicles; a deal can land in several (Sold and Deployed, say).
 */
function pivot(
  deals: DemandDeal[],
  by: GroupBy,
  columns: Column[],
  place: (d: DemandDeal) => { column: string; vehicles: number }[],
  /** Which column orders the rows; the row total when not given. */
  sortColumn?: string,
): Pivot {
  const index = new Map(columns.map((c, i) => [c.key, i]));
  const groups = new Map<string, { key: string; label: string; rank: number; cells: Cell[] }>();
  for (const d of deals) {
    const spots = place(d).filter((s) => s.vehicles !== 0 && index.has(s.column));
    if (!spots.length) continue;
    const g = groupOf(d, by);
    let row = groups.get(g.key);
    if (!row) groups.set(g.key, (row = { ...g, cells: columns.map(zero) }));
    for (const s of spots) add(row.cells[index.get(s.column)!]!, s.vehicles, d.price);
  }

  const sortIndex = sortColumn !== undefined ? index.get(sortColumn) : undefined;
  const rows = [...groups.values()].map((r) => ({
    key: r.key,
    label: r.label,
    rank: r.rank,
    cells: r.cells,
    // With a sort column the total is that column (Sold), not a sum of
    // columns that overlap (Sold already contains Deployed).
    total:
      sortIndex !== undefined
        ? { ...r.cells[sortIndex]! }
        : r.cells.reduce((t, c) => ({ vehicles: t.vehicles + c.vehicles, revenue: t.revenue + c.revenue }), zero()),
  }));

  rows.sort((a, b) =>
    by === "category"
      ? a.rank - b.rank
      : b.total.vehicles - a.total.vehicles || a.label.localeCompare(b.label),
  );

  const totals = columns.map((_, i) =>
    rows.reduce(
      (t, r) => ({ vehicles: t.vehicles + r.cells[i]!.vehicles, revenue: t.revenue + r.cells[i]!.revenue }),
      zero(),
    ),
  );
  const total = rows.reduce(
    (t, r) => ({ vehicles: t.vehicles + r.total.vehicles, revenue: t.revenue + r.total.revenue }),
    zero(),
  );
  return { columns, rows: rows.map(({ rank: _rank, ...r }) => r), totals, total };
}

const monthKey = (date: string) => date.slice(0, 7);

export function monthShort(key: string) {
  const [y, m] = key.split("-").map(Number);
  return new Date(Date.UTC(y!, m! - 1, 1)).toLocaleDateString("en-IN", {
    month: "short",
    year: "2-digit",
    timeZone: "UTC",
  });
}

/* ----------------------------------------------------------------- forecast */

export const OVERDUE = "overdue";

/**
 * Open deals by expected closing month, full fleet. A deal whose month has
 * already passed is in Overdue rather than off the edge — it is still open,
 * and the same rule the CRM's own Forecast follows.
 */
export function forecastPivot(deals: DemandDeal[], by: GroupBy, months: string[]) {
  const open = deals.filter((d) => (OPEN_STAGES as string[]).includes(d.stage));
  const first = months[0]!;
  const anyOverdue = open.some((d) => d.expectedCloseDate && monthKey(d.expectedCloseDate) < first);
  const columns: Column[] = [
    ...(anyOverdue ? [{ key: OVERDUE, label: "Overdue", tone: "warn" as const }] : []),
    ...months.map((m) => ({ key: m, label: monthShort(m) })),
  ];
  const grid = pivot(open, by, columns, (d) => {
    if (!d.expectedCloseDate) return [];
    const m = monthKey(d.expectedCloseDate);
    return [{ column: m < first ? OVERDUE : m, vehicles: d.fleetSize }];
  });
  // Open deals nobody has dated, or dated past the window: said, not hidden.
  const undated = open.filter((d) => !d.expectedCloseDate);
  const later = open.filter((d) => d.expectedCloseDate && monthKey(d.expectedCloseDate) > months[months.length - 1]!);
  return {
    ...grid,
    undated: sum(undated, (d) => d.fleetSize),
    later: sum(later, (d) => d.fleetSize),
  };
}

/* --------------------------------------------------------------- deployment */

const stillToGo = (d: DemandDeal) =>
  Math.max(0, d.fleetSize - d.vehiclesDeployed - d.vehiclesDropped);

export const STATUS_COLUMNS: Column[] = [
  { key: "sold", label: "Sold" },
  { key: "deployed", label: "Deployed" },
  { key: "pending", label: "To deploy", tone: "warn" },
  { key: "dropped", label: "Dropped", tone: "muted" },
];

/** Won deals: how much of what was sold is on the road. */
export function deploymentStatusPivot(deals: DemandDeal[], by: GroupBy) {
  const won = deals.filter((d) => d.stage === "closed_won");
  return pivot(
    won,
    by,
    STATUS_COLUMNS,
    (d) => [
      { column: "sold", vehicles: d.fleetSize },
      { column: "deployed", vehicles: d.vehiclesDeployed },
      { column: "pending", vehicles: stillToGo(d) },
      { column: "dropped", vehicles: d.vehiclesDropped },
    ],
    "sold",
  );
}

/**
 * What is still to deploy, by the month it is due. A due date already gone is
 * Overdue; beyond the window is Later; a won deal with no date is No date.
 */
export function deploymentSchedulePivot(deals: DemandDeal[], by: GroupBy, months: string[]) {
  const owed = deals.filter((d) => d.stage === "closed_won" && stillToGo(d) > 0);
  const first = months[0]!;
  const last = months[months.length - 1]!;
  const columnOf = (d: DemandDeal) => {
    if (!d.deploymentDate) return "nodate";
    const m = monthKey(d.deploymentDate);
    return m < first ? OVERDUE : m > last ? "later" : m;
  };
  const used = new Set(owed.map(columnOf));
  const columns: Column[] = [
    ...(used.has(OVERDUE) ? [{ key: OVERDUE, label: "Overdue", tone: "warn" as const }] : []),
    ...months.map((m) => ({ key: m, label: monthShort(m) })),
    ...(used.has("later") ? [{ key: "later", label: "Later" }] : []),
    ...(used.has("nodate") ? [{ key: "nodate", label: "No date", tone: "muted" as const }] : []),
  ];
  return pivot(owed, by, columns, (d) => [{ column: columnOf(d), vehicles: stillToGo(d) }]);
}

/* ---------------------------------------------------------------- headlines */

function sum<T>(list: T[], f: (x: T) => number) {
  return list.reduce((s, x) => s + f(x), 0);
}

/** The four numbers across the top of the page. */
export function headlines(deals: DemandDeal[], months: string[]) {
  const won = deals.filter((d) => d.stage === "closed_won");
  const open = deals.filter((d) => (OPEN_STAGES as string[]).includes(d.stage));
  const last = months[months.length - 1]!;
  const inWindow = open.filter((d) => d.expectedCloseDate && monthKey(d.expectedCloseDate) <= last);
  const cell = (list: DemandDeal[], vehicles: (d: DemandDeal) => number): Cell => ({
    vehicles: sum(list, vehicles),
    revenue: sum(list, (d) => vehicles(d) * (d.price ?? 0)),
  });
  return {
    deployed: cell(won, (d) => d.vehiclesDeployed),
    toDeploy: cell(won, stillToGo),
    forecast: cell(inWindow, (d) => d.fleetSize),
    pipeline: cell(open, (d) => d.fleetSize),
  };
}

/** Narrow before grouping: the page's City and Category filters. */
export function filterDeals(
  deals: DemandDeal[],
  f: { cityId?: string; category?: string },
) {
  return deals.filter(
    (d) =>
      (!f.cityId || (d.cityId ?? "none") === f.cityId) &&
      (!f.category || (d.category ?? "none") === f.category),
  );
}
