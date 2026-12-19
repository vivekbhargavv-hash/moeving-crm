/**
 * The leadership page's arithmetic (Vivek, Dec 2026): vehicles the ops team
 * has to put on the road, by city, then by client, in three columns — 1T,
 * 1.7T and HCV.
 *
 *   Ready        signed (won) or contracting deals: every vehicle of the fleet
 *                not yet deployed or dropped. This is what ops must deploy.
 *   Coming next  deals in negotiation, full fleet: likely to become ready.
 *
 * Earlier stages are left out — this is a deployment board, not a forecast.
 *
 * Kept free of React and the database: the page hands in one row per deal and
 * gets back finished rows, so every number on it is tested here.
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
  expectedCloseDate: string | null;
  deploymentDate: string | null;
};

/** Vehicles by category. `other` holds deals with no vehicle type set. */
export type Counts = { "1t": number; "1_7t": number; hcv: number; other: number; total: number };

export const READY_STAGES = ["closed_won", "contracting"] as const;
export const NEXT_STAGES = ["negotiation"] as const;

export const NO_CITY = "No city set";

export type ClientRow = {
  key: string;
  label: string;
  ready: Counts;
  next: Counts;
  /** Earliest date a ready vehicle is due, YYYY-MM-DD; null when none is dated. */
  due: string | null;
  /** True when the client has ready vehicles whose date has gone by. */
  overdue: boolean;
};

export type CityRow = { key: string; label: string; ready: Counts; next: Counts; clients: ClientRow[] };

export type DeployBoard = {
  ready: Counts;
  next: Counts;
  /** Ready vehicles whose due date has already gone by. */
  overdue: number;
  cities: CityRow[];
};

const empty = (): Counts => ({ "1t": 0, "1_7t": 0, hcv: 0, other: 0, total: 0 });

function addTo(c: Counts, category: string | null, vehicles: number) {
  const k = category === "1t" || category === "1_7t" || category === "hcv" ? category : "other";
  c[k] += vehicles;
  c.total += vehicles;
}

const stillToGo = (d: DemandDeal) =>
  Math.max(0, d.fleetSize - d.vehiclesDeployed - d.vehiclesDropped);

const isReady = (d: DemandDeal) => (READY_STAGES as readonly string[]).includes(d.stage);
const isNext = (d: DemandDeal) => (NEXT_STAGES as readonly string[]).includes(d.stage);

/** A won deal is due on its deployment date; a contracting one may only have its closing date. */
const dueDate = (d: DemandDeal) => d.deploymentDate ?? d.expectedCloseDate;

/** Most ready first, then most coming next, then by name. */
const byDemand = (a: { label: string; ready: Counts; next: Counts }, b: typeof a) =>
  b.ready.total - a.ready.total || b.next.total - a.next.total || a.label.localeCompare(b.label);

export function deployBoard(deals: DemandDeal[], today: string): DeployBoard {
  const board: DeployBoard = { ready: empty(), next: empty(), overdue: 0, cities: [] };
  const cities = new Map<string, CityRow & { byClient: Map<string, ClientRow> }>();

  for (const d of deals) {
    const ready = isReady(d) ? stillToGo(d) : 0;
    const next = isNext(d) ? d.fleetSize : 0;
    if (!ready && !next) continue;

    const cityKey = d.cityId ?? "none";
    let city = cities.get(cityKey);
    if (!city) {
      city = { key: cityKey, label: d.city ?? NO_CITY, ready: empty(), next: empty(), clients: [], byClient: new Map() };
      cities.set(cityKey, city);
    }
    let client = city.byClient.get(d.accountId);
    if (!client) {
      client = { key: d.accountId, label: d.client, ready: empty(), next: empty(), due: null, overdue: false };
      city.byClient.set(d.accountId, client);
    }

    if (ready) {
      for (const c of [board.ready, city.ready, client.ready]) addTo(c, d.category, ready);
      const due = dueDate(d);
      if (due) {
        if (!client.due || due < client.due) client.due = due;
        if (due < today) {
          client.overdue = true;
          board.overdue += ready;
        }
      }
    }
    if (next) for (const c of [board.next, city.next, client.next]) addTo(c, d.category, next);
  }

  board.cities = [...cities.values()]
    .map((c) => ({
      key: c.key,
      label: c.label,
      ready: c.ready,
      next: c.next,
      clients: [...c.byClient.values()].sort(byDemand),
    }))
    // Deals with no city go last, whatever their size: they are a gap to fix, not a place.
    .sort((a, b) => Number(a.key === "none") - Number(b.key === "none") || byDemand(a, b));
  return board;
}
