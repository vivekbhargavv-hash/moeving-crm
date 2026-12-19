import type { Metadata } from "next";
import Link from "next/link";
import { after } from "next/server";

import {
  deploymentSchedulePivot,
  deploymentStatusPivot,
  filterDeals,
  forecastPivot,
  GROUP_LABEL,
  headlines,
  type Cell,
  type GroupBy,
  type Measure,
  type Pivot,
} from "@/lib/demand";
import { FORECAST_MONTHS } from "@/lib/forecast";
import { cn, formatDateTimeInIndia, inrCompact, num, todayInIndia, upcomingMonths } from "@/lib/utils";
import { VEHICLE_CATEGORIES, NO_CATEGORY } from "@/lib/vehicle-categories";
import {
  getDemandDeals,
  recordLeadershipView,
  resolveLeadershipLink,
} from "@/server/demand-queries";

export const dynamic = "force-dynamic";

/**
 * The leadership demand page (Vivek, Dec 2026): Deployment and Forecast by
 * city, vehicle category or client, in vehicles or rupees, without signing in.
 *
 * The link in the address IS the access — made, counted and switched off in
 * Admin → Leadership links. It is read-only, rendered on the server with
 * plain links for every control (no app code runs in the browser), kept out of
 * search engines, and sends no referrer, so the token does not leak to a site
 * someone clicks through to.
 */
export const metadata: Metadata = {
  title: "Demand · Good Deal",
  robots: { index: false, follow: false, nocache: true },
  referrer: "no-referrer",
};

type Params = { tab: "deployment" | "forecast"; by: GroupBy; show: Measure; city?: string; cat?: string };

export default async function LeadershipPage({
  params,
  searchParams,
}: {
  params: Promise<{ token: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [{ token }, sp] = await Promise.all([params, searchParams]);
  const link = await resolveLeadershipLink(token);
  if (!link) return <Inactive />;
  after(() => recordLeadershipView(link.id));

  const one = (k: string) => (typeof sp[k] === "string" && sp[k] ? (sp[k] as string) : undefined);
  const p: Params = {
    tab: one("tab") === "forecast" ? "forecast" : "deployment",
    by: (["city", "category", "client"] as const).find((b) => b === one("by")) ?? "city",
    show: one("show") === "revenue" ? "revenue" : "vehicles",
    city: one("city"),
    cat: one("cat"),
  };

  const months = upcomingMonths(FORECAST_MONTHS, new Date(todayInIndia()));
  const all = await getDemandDeals(link.organizationId);
  const deals = filterDeals(all, { cityId: p.city, category: p.cat });
  const top = headlines(deals, months);

  // The city list comes from the deals themselves: a city with no demand has
  // nothing to show, and this page has no master data of its own.
  const cityOptions = [
    ...new Map(all.map((d) => [d.cityId ?? "none", d.city ?? "No city"])).entries(),
  ].sort((a, b) => a[1].localeCompare(b[1]));

  const href = (change: Partial<Params>) => {
    const next = { ...p, ...change };
    const q = new URLSearchParams();
    if (next.tab !== "deployment") q.set("tab", next.tab);
    if (next.by !== "city") q.set("by", next.by);
    if (next.show !== "vehicles") q.set("show", next.show);
    if (next.city) q.set("city", next.city);
    if (next.cat) q.set("cat", next.cat);
    const s = q.toString();
    return `/view/${token}${s ? `?${s}` : ""}`;
  };

  const show = (c: Cell) => (p.show === "revenue" ? inrCompact(c.revenue) : num(c.vehicles));
  const unit = p.show === "revenue" ? "₹ a month" : "vehicles";

  return (
    <div className="min-h-dvh bg-canvas">
      <div className="mx-auto max-w-6xl px-4 py-5 md:px-6 md:py-8">
        <header className="mb-5">
          <p className="text-[12px] font-semibold uppercase tracking-wide text-muted">
            {link.organizationName} · Demand
          </p>
          <h1 className="text-2xl font-semibold tracking-tight md:text-3xl">
            Deployment &amp; Forecast
          </h1>
          <p className="mt-1 text-[13px] text-muted">
            Live from the CRM · {formatDateTimeInIndia(new Date())} · view only
          </p>
        </header>

        {/* Headlines: always both halves of the story, whatever tab is open. */}
        <section aria-label="Headlines" className="mb-5 grid grid-cols-2 gap-2.5 md:grid-cols-4 md:gap-3">
          <Tile label="Deployed" value={show(top.deployed)} sub={p.show === "revenue" ? `${num(top.deployed.vehicles)} vehicles on the road` : `${inrCompact(top.deployed.revenue)} a month`} />
          <Tile label="Still to deploy" value={show(top.toDeploy)} sub={p.show === "revenue" ? `${num(top.toDeploy.vehicles)} vehicles won, not yet out` : `${inrCompact(top.toDeploy.revenue)} a month`} />
          <Tile label={`Forecast, next ${FORECAST_MONTHS} months`} value={show(top.forecast)} sub="expected to close, incl. overdue" />
          <Tile label="Whole open pipeline" value={show(top.pipeline)} sub="every open deal, full fleet" />
        </section>

        {/* Controls: one row of switches, then the filters. All plain links. */}
        <nav aria-label="View" className="mb-3 flex flex-wrap items-center gap-2">
          <Switch
            label="Tab"
            options={[
              { label: "Deployment", href: href({ tab: "deployment" }), on: p.tab === "deployment" },
              { label: "Forecast", href: href({ tab: "forecast" }), on: p.tab === "forecast" },
            ]}
          />
          <Switch
            label="Group by"
            options={(["city", "category", "client"] as const).map((b) => ({
              label: GROUP_LABEL[b] === "Vehicle category" ? "Vehicle" : GROUP_LABEL[b],
              href: href({ by: b }),
              on: p.by === b,
            }))}
          />
          <Switch
            label="Show"
            options={[
              { label: "Vehicles", href: href({ show: "vehicles" }), on: p.show === "vehicles" },
              { label: "₹ Revenue", href: href({ show: "revenue" }), on: p.show === "revenue" },
            ]}
          />
        </nav>
        <div className="mb-5 flex flex-wrap items-center gap-1.5 text-[13px]">
          <span className="mr-1 font-medium text-muted">Filter</span>
          <Chip href={href({ city: undefined })} on={!p.city}>All cities</Chip>
          {cityOptions.map(([id, name]) => (
            <Chip key={id} href={href({ city: id })} on={p.city === id}>{name}</Chip>
          ))}
          <span className="mx-1 h-5 w-px bg-line" aria-hidden="true" />
          <Chip href={href({ cat: undefined })} on={!p.cat}>All vehicles</Chip>
          {VEHICLE_CATEGORIES.map((c) => (
            <Chip key={c.value} href={href({ cat: c.value })} on={p.cat === c.value}>{c.label}</Chip>
          ))}
          {all.some((d) => !d.category) ? (
            <Chip href={href({ cat: "none" })} on={p.cat === "none"}>{NO_CATEGORY}</Chip>
          ) : null}
        </div>

        {p.tab === "deployment" ? (
          <>
            <Grid
              title={`Won deals by ${GROUP_LABEL[p.by].toLowerCase()}`}
              note={`Every won deal: what was sold, what is on the road, what is still to go out, and what was dropped. In ${unit}${p.show === "revenue" ? " — the monthly rent of those vehicles" : ""}.`}
              grid={deploymentStatusPivot(deals, p.by)}
              by={p.by}
              show={show}
              totalLabel={null}
              empty="No won deals match."
            />
            <Grid
              title="Still to deploy, by month due"
              note={`Vehicles won but not yet on the road, by their deployment date. In ${unit}.`}
              grid={deploymentSchedulePivot(deals, p.by, months)}
              by={p.by}
              show={show}
              totalLabel="Total"
              empty="Nothing is waiting to be deployed."
            />
          </>
        ) : (
          <ForecastSection deals={deals} by={p.by} months={months} show={show} unit={unit} />
        )}

        <footer className="mt-8 border-t border-line pt-4 text-[12px] leading-relaxed text-muted">
          Revenue is monthly: each deal&apos;s rent per vehicle times its vehicles.
          Forecast counts each open deal&apos;s full fleet in the month it is
          expected to close; it is not weighted by how likely the deal is.
          Vehicle categories: 1T (Tata Ace), 1.7T (Switch, Eicher, Montra), HCV
          (Ultra series). This link was shared with you by MoEVing — please do
          not forward it.
        </footer>
      </div>
    </div>
  );
}

function ForecastSection({
  deals,
  by,
  months,
  show,
  unit,
}: {
  deals: Parameters<typeof forecastPivot>[0];
  by: GroupBy;
  months: string[];
  show: (c: Cell) => string;
  unit: string;
}) {
  const grid = forecastPivot(deals, by, months);
  const aside = [
    grid.later ? `${num(grid.later)} more vehicles are expected to close after ${months.length} months` : "",
    grid.undated ? `${num(grid.undated)} vehicles are in open deals with no closing month yet` : "",
  ].filter(Boolean);
  return (
    <Grid
      title={`Expected to close, by ${GROUP_LABEL[by].toLowerCase()}`}
      note={`Open deals by the month they are expected to close, full fleet. In ${unit}.${aside.length ? ` Not shown: ${aside.join("; ")}.` : ""}`}
      grid={grid}
      by={by}
      show={show}
      totalLabel="Total"
      empty="No open deals match."
    />
  );
}

function Grid({
  title,
  note,
  grid,
  by,
  show,
  totalLabel,
  empty,
}: {
  title: string;
  note: string;
  grid: Pivot;
  by: GroupBy;
  show: (c: Cell) => string;
  /** The row-total column's heading, or null when the columns already are totals. */
  totalLabel: string | null;
  empty: string;
}) {
  return (
    <section className="mb-6">
      <h2 className="text-[15px] font-semibold tracking-tight">{title}</h2>
      <p className="mb-2.5 text-[12.5px] text-muted">{note}</p>
      {grid.rows.length === 0 ? (
        <p className="rounded-[14px] border border-line bg-white px-4 py-6 text-center text-sm text-muted">
          {empty}
        </p>
      ) : (
        <div className="overflow-x-auto rounded-[14px] border border-line bg-white shadow-[0_1px_2px_rgba(16,24,40,0.04)]">
          <table className="w-full border-collapse text-[13.5px]">
            <thead>
              <tr className="border-b border-line text-[12px] text-muted">
                <th scope="col" className="sticky left-0 z-10 bg-white px-3 py-2.5 text-left font-semibold">
                  {GROUP_LABEL[by]}
                </th>
                {grid.columns.map((c) => (
                  <th
                    key={c.key}
                    scope="col"
                    className={cn(
                      "whitespace-nowrap px-3 py-2.5 text-right font-semibold",
                      c.tone === "warn" && "text-amber-800",
                    )}
                  >
                    {c.label}
                  </th>
                ))}
                {totalLabel ? (
                  <th scope="col" className="whitespace-nowrap px-3 py-2.5 text-right font-semibold text-ink">
                    {totalLabel}
                  </th>
                ) : null}
              </tr>
            </thead>
            <tbody>
              {grid.rows.map((r) => (
                <tr key={r.key} className="border-b border-line last:border-0 hover:bg-canvas/60">
                  <th
                    scope="row"
                    className="sticky left-0 z-10 max-w-[180px] truncate bg-white px-3 py-2.5 text-left font-medium md:max-w-[280px]"
                    title={r.label}
                  >
                    {r.label}
                  </th>
                  {r.cells.map((c, i) => (
                    <td
                      key={grid.columns[i]!.key}
                      className={cn(
                        "tabular whitespace-nowrap px-3 py-2.5 text-right",
                        c.vehicles === 0 && "text-line",
                        grid.columns[i]!.tone === "muted" && c.vehicles !== 0 && "text-muted",
                      )}
                    >
                      {c.vehicles === 0 ? "–" : show(c)}
                    </td>
                  ))}
                  {totalLabel ? (
                    <td className="tabular whitespace-nowrap px-3 py-2.5 text-right font-semibold">
                      {show(r.total)}
                    </td>
                  ) : null}
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="border-t-2 border-line bg-canvas font-semibold">
                <th scope="row" className="sticky left-0 z-10 bg-canvas px-3 py-2.5 text-left">
                  Total
                </th>
                {grid.totals.map((c, i) => (
                  <td key={grid.columns[i]!.key} className="tabular whitespace-nowrap px-3 py-2.5 text-right">
                    {c.vehicles === 0 ? "–" : show(c)}
                  </td>
                ))}
                {totalLabel ? (
                  <td className="tabular whitespace-nowrap px-3 py-2.5 text-right">{show(grid.total)}</td>
                ) : null}
              </tr>
            </tfoot>
          </table>
        </div>
      )}
    </section>
  );
}

function Tile({ label, value, sub }: { label: string; value: string; sub: string }) {
  return (
    <div className="rounded-[14px] border border-line bg-white px-3.5 py-3 shadow-[0_1px_2px_rgba(16,24,40,0.04)]">
      <p className="text-[12px] font-medium text-muted">{label}</p>
      <p className="tabular mt-0.5 text-[24px] font-bold leading-tight tracking-tight md:text-[28px]">{value}</p>
      <p className="mt-0.5 text-[11.5px] text-muted">{sub}</p>
    </div>
  );
}

function Switch({
  label,
  options,
}: {
  label: string;
  options: { label: string; href: string; on: boolean }[];
}) {
  return (
    <div role="group" aria-label={label} className="flex h-11 rounded-xl border border-line bg-white p-[3px]">
      {options.map((o) => (
        <Link
          key={o.label}
          href={o.href}
          scroll={false}
          aria-current={o.on ? "true" : undefined}
          className={cn(
            "flex items-center rounded-lg px-3 text-[13.5px] font-semibold transition",
            o.on ? "bg-ink text-white" : "text-muted hover:bg-canvas hover:text-ink",
          )}
        >
          {o.label}
        </Link>
      ))}
    </div>
  );
}

function Chip({ href, on, children }: { href: string; on: boolean; children: React.ReactNode }) {
  return (
    <Link
      href={href}
      scroll={false}
      aria-current={on ? "true" : undefined}
      className={cn(
        "flex h-9 items-center rounded-full border px-3 font-medium",
        on ? "border-brand bg-brand-soft text-brand-ink" : "border-line bg-white text-muted hover:text-ink",
      )}
    >
      {children}
    </Link>
  );
}

function Inactive() {
  return (
    <div className="flex min-h-dvh flex-col items-center justify-center gap-3 bg-canvas px-6 text-center">
      <h1 className="text-xl font-semibold tracking-tight">This link is not active</h1>
      <p className="max-w-sm text-sm text-muted">
        It may have been switched off, or copied incompletely. Ask whoever shared
        it with you for a new one.
      </p>
    </div>
  );
}
