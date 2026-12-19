/**
 * Plan vs actual for the leadership page (Vivek, Dec 2026).
 *
 * The plan is a number of vehicles on the road by each month end, per
 * vehicle category (1T, 1.7T, HCV). "Actual" is what will be on the road
 * without finding any new demand:
 *
 *   actual = deployed (Admin's fleet count) + ready (signed demand in the CRM)
 *
 * Deals in negotiation are shown beside it, never counted in it.
 *
 * Two follow-ups fall out:
 *   Sales        demand still to find = goal − actual (and what is left if
 *                every negotiation closes).
 *   Procurement  signed demand with no vehicle: ready demand not already
 *                assigned a vehicle, less the idle vehicles that could take
 *                it. Idle vehicles left over need demand.
 *
 * Free of React and the database: the page and Admin hand rows in, and every
 * number they show is tested here.
 */

export type Cat = "1t" | "1_7t" | "hcv";
export const CATS: { key: Cat; label: string }[] = [
  { key: "1t", label: "1T" },
  { key: "1_7t", label: "1.7T" },
  { key: "hcv", label: "HCV" },
];

export type InventoryRow = { category: Cat; owned: number; deployed: number; assigned: number };
export type PlanRow = { month: string; category: Cat; target: number | null; arriving: number | null };
export type ByCat = Record<Cat, number>;

export type Status = { kind: "behind" | "pace" | "ahead" | "covered"; label: string };

export type PlanBar = {
  key: Cat | "all";
  label: string;
  /** The goal: the target of the last planned month. */
  target: number;
  deployed: number;
  ready: number;
  next: number;
  actual: number;
  /** Month-end targets, in order, for the ticks on the bar. */
  ticks: { month: string; label: string; target: number }[];
  status: Status | null;
  /** "78 short of the Jan target (170)", or that every target is covered. */
  gapNote: string | null;
};

export type PlanView = {
  hasFleet: boolean;
  hasPlan: boolean;
  /** The month the goal is set for, YYYY-MM-01; null with no plan. */
  goalMonth: string | null;
  bars: PlanBar[];
  sales: { key: Cat; label: string; toFind: number; afterNext: number }[];
  supply: {
    key: Cat;
    label: string;
    owned: number;
    idle: number;
    /** Signed demand that neither an assigned nor an idle vehicle covers. */
    noVehicle: number;
    /** Idle vehicles no signed demand is waiting for. */
    idleUnused: number;
    /** New vehicles planned to have arrived by the goal month. */
    arriving: number;
  }[];
  months: { month: string; label: string; target: number; actual: number; gap: number; daysLeft: number }[];
};

const zero = (): ByCat => ({ "1t": 0, "1_7t": 0, hcv: 0 });

/** "2027-01-01" → its last day, "2027-01-31". */
export function monthEnd(month: string) {
  const [y, m] = month.split("-").map(Number) as [number, number];
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export const monthShort = (month: string) => MONTHS[Number(month.slice(5, 7)) - 1]!;
/** "2026-12-01" → "31 Dec". */
export const monthEndLabel = (month: string) => `${Number(monthEnd(month).slice(8, 10))} ${monthShort(month)}`;

const daysBetween = (from: string, to: string) =>
  Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);

function statusOf(actual: number, ticks: PlanBar["ticks"]): { status: Status | null; gapNote: string | null } {
  const set = ticks.filter((t) => t.target > 0);
  if (!set.length) return { status: null, gapNote: null };
  const i = set.findIndex((t) => t.target > actual);
  if (i === -1) return { status: { kind: "covered", label: "Plan covered" }, gapNote: "Every target is covered" };
  const miss = set[i]!;
  const gapNote = `${miss.target - actual} short of the ${miss.label} target (${miss.target})`;
  if (i === 0) return { status: { kind: "behind", label: `Behind for ${miss.label}` }, gapNote };
  if (i === 1) return { status: { kind: "pace", label: `On pace for ${set[0]!.label}` }, gapNote };
  return { status: { kind: "ahead", label: "Ahead of plan" }, gapNote };
}

export function planVsActual(input: {
  inventory: InventoryRow[];
  plan: PlanRow[];
  ready: ByCat;
  next: ByCat;
  today: string;
}): PlanView {
  const { inventory, ready, next, today } = input;
  const thisMonth = `${today.slice(0, 7)}-01`;

  const owned = zero();
  const deployed = zero();
  const assigned = zero();
  for (const r of inventory) {
    owned[r.category] += r.owned;
    deployed[r.category] += r.deployed;
    assigned[r.category] += r.assigned;
  }

  // Past months are history, not plan.
  const plan = input.plan.filter((p) => p.month >= thisMonth);
  const months = [...new Set(plan.filter((p) => p.target !== null).map((p) => p.month))].sort();
  const goalMonth = months.at(-1) ?? null;
  const targetOf = (cat: Cat, month: string) =>
    plan.find((p) => p.category === cat && p.month === month)?.target ?? 0;
  const arrivingBy = (cat: Cat) => {
    const rows = plan.filter((p) => p.category === cat && p.arriving !== null).sort((a, b) => (a.month < b.month ? -1 : 1));
    return rows.at(-1)?.arriving ?? 0;
  };

  const bar = (key: Cat | "all", label: string, cats: Cat[]): PlanBar => {
    const sum = (b: ByCat) => cats.reduce((s, c) => s + b[c], 0);
    const ticks = months.map((m) => ({
      month: m,
      label: monthShort(m),
      target: cats.reduce((s, c) => s + targetOf(c, m), 0),
    }));
    const actual = sum(deployed) + sum(ready);
    return {
      key,
      label,
      target: ticks.at(-1)?.target ?? 0,
      deployed: sum(deployed),
      ready: sum(ready),
      next: sum(next),
      actual,
      ticks,
      ...statusOf(actual, ticks),
    };
  };

  const bars = [bar("all", "All vehicles", CATS.map((c) => c.key)), ...CATS.map((c) => bar(c.key, c.label, [c.key]))];
  const all = bars[0]!;

  return {
    hasFleet: inventory.some((r) => r.owned > 0),
    hasPlan: goalMonth !== null,
    goalMonth,
    bars,
    sales: CATS.map((c) => {
      const b = bars.find((x) => x.key === c.key)!;
      const toFind = Math.max(0, b.target - b.actual);
      return { key: c.key, label: c.label, toFind, afterNext: Math.max(0, toFind - b.next) };
    }),
    supply: CATS.map((c) => {
      const idle = Math.max(0, owned[c.key] - deployed[c.key] - assigned[c.key]);
      const waiting = Math.max(0, ready[c.key] - assigned[c.key]);
      return {
        key: c.key,
        label: c.label,
        owned: owned[c.key],
        idle,
        noVehicle: Math.max(0, waiting - idle),
        idleUnused: Math.max(0, idle - waiting),
        arriving: arrivingBy(c.key),
      };
    }),
    months: months.map((m) => {
      const target = all.ticks.find((t) => t.month === m)!.target;
      return {
        month: m,
        label: monthEndLabel(m),
        target,
        actual: all.actual,
        gap: target - all.actual,
        daysLeft: Math.max(0, daysBetween(today, monthEnd(m))),
      };
    }),
  };
}

/** The months Admin plans in: this one and the five after it, as YYYY-MM-01. */
export function planningMonths(today: string, count = 6) {
  const [y, m] = today.split("-").map(Number) as [number, number];
  return Array.from({ length: count }, (_, i) =>
    new Date(Date.UTC(y, m - 1 + i, 1)).toISOString().slice(0, 10),
  );
}
