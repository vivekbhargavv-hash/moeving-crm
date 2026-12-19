"use client";

import { ChevronRight, Download, IndianRupee, Loader2, Truck } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import * as React from "react";

import { Badge, Button, Segmented, Sheet } from "@/components/ui";
import { startNavigation } from "@/lib/busy";
import { STAGES, STAGE_MAP } from "@/lib/constants";
import type { SalesStage } from "@/db/schema";
import { cn, formatDate, inrCompact, monthLabel, monthLabelLong, num } from "@/lib/utils";
import { OVERDUE } from "@/lib/forecast";
import { loadDrilldown } from "@/server/forecast-actions";

const FIELD = "h-11 w-full min-w-0 rounded-xl px-2 text-[12px] font-medium";
import { VEHICLE_CATEGORIES } from "@/lib/vehicle-categories";
import type { ForecastCell, OpportunityCard, OpportunityFilters } from "@/server/queries";

type Row = {
  key: string;
  cityId: string | null;
  city: string;
  cells: ForecastCell[];
  total: ForecastCell;
};

type Group = {
  vehicleType: string;
  fleet: number;
  value: number;
  items: OpportunityCard[];
};

/** "Overdue" for the column of slipped dates, otherwise "Oct". */
const columnLabel = (m: string) => (m === OVERDUE ? "Overdue" : monthLabel(m));
const columnLabelLong = (m: string) =>
  m === OVERDUE ? "Overdue — closing date has passed" : monthLabelLong(m);

/** The deals a city expects to close in one month. */
type MonthDeals = { month: string; items: OpportunityCard[] };

export function ForecastGrid({
  months,
  rows,
  monthTotals,
  undated,
  filters,
  options,
}: {
  months: string[];
  rows: Row[];
  monthTotals: ForecastCell[];
  /** Open deals with no expected closing date, so in no column. */
  undated: number;
  filters: OpportunityFilters;
  options: {
    cities: { id: string; name: string }[];
    vehicleTypes: { id: string; name: string }[];
    users: { id: string; name: string }[];
  };
}) {
  const [metric, setMetric] = React.useState<"fleet" | "value">("fleet");
  const [drill, setDrill] = React.useState<{
    city: string;
    cityId: string | null;
    month: string;
  } | null>(null);
  const [groups, setGroups] = React.useState<Group[] | null>(null);
  const [open, setOpen] = React.useState<string | null>(null);
  const [expanded, setExpanded] = React.useState<string | null>(null);
  const [clients, setClients] = React.useState<MonthDeals[] | null>(null);

  /**
   * Expanding a city asks for the same drill-down data, a month at a time,
   * across the whole window.
   *
   * The month each answer came from is kept rather than flattened away: this
   * is a forecast, so "who closes in November" is the question, and a single
   * list sorted by fleet size answered a different one.
   */
  React.useEffect(() => {
    if (!expanded) return;
    setClients(null);
    const row = rows.find((r) => r.key === expanded);
    if (!row) return;
    let cancelled = false;
    Promise.all(
      months.map((m) =>
        loadDrilldown(row.cityId, m, filters).then((groups) => ({
          month: m,
          items: (groups as Group[])
            .flatMap((g) => g.items)
            // Biggest first inside a month: the deal that moves the number.
            .sort((a, b) => b.fleetSize - a.fleetSize),
        })),
      ),
    ).then((all) => {
      if (cancelled) return;
      setClients(all.filter((m) => m.items.length > 0));
    });
    return () => {
      cancelled = true;
    };
  }, [expanded, months, rows, filters]);

  React.useEffect(() => {
    if (!drill) return;
    setGroups(null);
    setOpen(null);
    let cancelled = false;
    loadDrilldown(drill.cityId, drill.month, filters).then((result) => {
      if (!cancelled) setGroups(result as Group[]);
    });
    return () => {
      cancelled = true;
    };
  }, [drill, filters]);

  const max = Math.max(
    1,
    ...rows.flatMap((r) => r.cells.map((c) => (metric === "fleet" ? c.fleet : c.value))),
  );

  const show = (c: ForecastCell) =>
    metric === "fleet"
      ? c.fleet
        ? num(c.fleet)
        : "·"
      : c.value
        ? inrCompact(c.value)
        : "·";

  return (
    <div>
      <FilterBar filters={filters} options={options} metric={metric} setMetric={setMetric} />

      <div className="relative">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-y-0 right-0 z-20 w-10 rounded-r-[14px] bg-gradient-to-l from-white to-transparent sm:hidden"
        />
        <div className="no-scrollbar overflow-x-auto rounded-[14px] border border-line bg-white">
        <table className="w-full border-collapse text-sm">
          <thead>
            <tr className="border-b border-line">
              <th className="sticky left-0 z-10 bg-white py-2.5 pl-3 pr-1 text-left text-[12px] font-semibold uppercase tracking-wide text-muted">
                City
              </th>
              {months.map((m) => (
                <th
                  key={m}
                  // One width for every column, Overdue included: the word
                  // is longer than "Oct", and left to itself the table gave
                  // that column the extra space, which read as more weight.
                  // The city column takes whatever width is left over.
                  className={cn(
                    "w-14 min-w-14 px-1 py-2.5 text-center font-semibold uppercase",
                    m === OVERDUE
                      ? "text-[10px] tracking-normal text-rose-700"
                      : "text-[12px] tracking-wide text-muted",
                  )}
                >
                  {columnLabel(m)}
                </th>
              ))}
              <th className="hidden px-3 py-3 text-right text-[13px] font-semibold uppercase tracking-wide text-muted sm:table-cell">
                Total
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <React.Fragment key={r.key}>
              <tr className="border-b border-line last:border-0">
                <th className="sticky left-0 z-10 bg-white py-2 pl-3 pr-1 text-left text-[13px] font-semibold">
                  <button
                    onClick={() => setExpanded(expanded === r.key ? null : r.key)}
                    className="flex h-11 items-center gap-1 text-left active:opacity-70"
                    aria-expanded={expanded === r.key}
                  >
                    <ChevronRight
                      size={14}
                      className={cn(
                        "shrink-0 text-muted transition",
                        expanded === r.key && "rotate-90",
                      )}
                    />
                    {r.city}
                  </button>
                </th>
                {r.cells.map((c, i) => {
                  const n = metric === "fleet" ? c.fleet : c.value;
                  const intensity = n / max;
                  return (
                    <td key={months[i]} className="p-1 text-center">
                      <button
                        disabled={!c.count}
                        // A bare "12" says nothing without the row and column
                        // a sighted reader gets from the grid around it.
                        aria-label={`${r.city}, ${columnLabelLong(months[i]!)}: ${
                          c.count
                            ? `${show(c)} ${metric === "fleet" ? "vehicles" : "a month"}, ${c.count} ${c.count === 1 ? "deal" : "deals"}`
                            : "nothing closing"
                        }`}
                        onClick={() =>
                          setDrill({ city: r.city, cityId: r.cityId, month: months[i]! })
                        }
                        className={cn(
                          "tabular h-11 w-full min-w-[42px] rounded-lg text-[15px] font-semibold transition",
                          c.count
                            ? "hover:ring-2 hover:ring-brand/30"
                            : "cursor-default text-muted/40",
                          // Late is rose everywhere in the app; it must not
                          // read as one more month of healthy pipeline.
                          c.count && months[i] === OVERDUE &&
                            "bg-rose-50 text-rose-700 ring-1 ring-rose-200",
                        )}
                        style={
                          c.count && months[i] !== OVERDUE
                            ? {
                                backgroundColor: `color-mix(in oklab, var(--color-brand) ${8 + intensity * 42}%, white)`,
                              }
                            : undefined
                        }
                      >
                        {show(c)}
                      </button>
                    </td>
                  );
                })}
                <td className="tabular hidden py-2 pl-1 pr-3 text-right text-[13px] font-bold sm:table-cell">
                  {show(r.total)}
                </td>
              </tr>
              {expanded === r.key ? (
                <tr className="border-b border-line bg-canvas/60">
                  <td colSpan={months.length + 2} className="p-0">
                    <div className="sticky left-0 w-[calc(100vw-2.5rem)] px-3 py-2 sm:w-auto">
                    {clients === null ? (
                      <p className="py-2 text-[13px] text-muted">Loading clients…</p>
                    ) : clients.length === 0 ? (
                      <p className="py-2 text-[13px] text-muted">
                        No open deals in this window.
                      </p>
                    ) : (
                      <div className="space-y-3">
                        {clients.map((m) => (
                          <div key={m.month}>
                            {/* The month is the heading, because a forecast is
                                read a month at a time. */}
                            <div className="flex items-baseline gap-2 border-b border-line pb-1">
                              <p
                                className={cn(
                                  "text-[12px] font-semibold uppercase tracking-wide",
                                  m.month === OVERDUE ? "text-rose-700" : "text-muted",
                                )}
                              >
                                {columnLabelLong(m.month)}
                              </p>
                              <p className="tabular ml-auto text-[12px] text-muted">
                                {num(m.items.reduce((a, o) => a + o.fleetSize, 0))}{" "}
                                veh ·{" "}
                                {inrCompact(m.items.reduce((a, o) => a + o.value, 0))}
                              </p>
                            </div>
                            <ul className="divide-y divide-line">
                              {m.items.map((o) => (
                                <li key={o.id}>
                                  <Link
                                    href={`/opportunities/${o.id}`}
                                    className="flex items-center gap-2 py-2.5 active:opacity-70"
                                  >
                                    <span
                                      className={cn(
                                        "h-2 w-2 shrink-0 rounded-full",
                                        STAGE_MAP[o.stage as SalesStage].dot,
                                      )}
                                    />
                                    <span className="min-w-0 flex-1 truncate text-[14px] font-medium">
                                      {o.accountName}
                                    </span>
                                    <span className="tabular shrink-0 text-[13px] text-muted">
                                      {o.fleetSize} × {o.vehicleType ?? "—"}
                                    </span>
                                    <span className="tabular w-[72px] shrink-0 whitespace-nowrap text-right text-[13px] font-semibold">
                                      {formatDate(o.expectedCloseDate)}
                                    </span>
                                  </Link>
                                </li>
                              ))}
                            </ul>
                          </div>
                        ))}
                      </div>
                    )}
                    </div>
                  </td>
                </tr>
              ) : null}
              </React.Fragment>
            ))}
            {rows.length === 0 ? (
              <tr>
                <td colSpan={months.length + 2} className="px-4 py-10 text-center text-muted">
                  No open deals with an expected closing date in this window.
                </td>
              </tr>
            ) : (
              <tr className="bg-canvas">
                <th className="sticky left-0 z-10 bg-canvas py-2.5 pl-3 pr-1 text-left text-[12px] font-semibold uppercase tracking-wide text-muted">
                  Total
                </th>
                {monthTotals.map((t, i) => (
                  <td
                    key={months[i]}
                    className={cn(
                      "tabular px-1 py-2.5 text-center text-[13px] font-semibold",
                      months[i] === OVERDUE && t.count && "text-rose-700",
                    )}
                  >
                    {show(t)}
                  </td>
                ))}
                <td className="tabular hidden py-2.5 pl-1 pr-3 text-right text-[13px] font-bold sm:table-cell">
                  {show(
                    monthTotals.reduce(
                      (a, c) => ({
                        fleet: a.fleet + c.fleet,
                        value: a.value + c.value,
                        count: a.count + c.count,
                      }),
                      { fleet: 0, value: 0, count: 0 },
                    ),
                  )}
                </td>
              </tr>
            )}
          </tbody>
        </table>
        </div>
      </div>
      <p className="mt-1.5 px-1 text-[11.5px] text-muted sm:hidden">
        Swipe the grid sideways for later months.
      </p>

      <p className="mt-3 px-1 text-xs text-muted">
        Open deals only, placed in the month of their expected closing date.
        {months[0] === OVERDUE
          ? " Overdue holds open deals whose closing month has already passed — move their date or their stage."
          : ""}
        {metric === "fleet" ? " Numbers are vehicles." : " Numbers are monthly value."}
      </p>
      {undated ? (
        <p className="mt-1 px-1 text-xs font-medium text-amber-700">
          {num(undated)} open {undated === 1 ? "deal has" : "deals have"} no
          expected closing date, so {undated === 1 ? "it is" : "they are"} in
          no month above.
        </p>
      ) : null}

      <Sheet
        open={Boolean(drill)}
        onClose={() => setDrill(null)}
        title={
          drill
            ? `${drill.city} · ${drill.month === OVERDUE ? "Overdue" : monthLabelLong(drill.month)}`
            : ""
        }
      >
        {groups === null ? (
          <div className="flex justify-center py-10 text-muted">
            <Loader2 className="animate-spin" />
          </div>
        ) : groups.length === 0 ? (
          <p className="py-10 text-center text-muted">Nothing here.</p>
        ) : (
          <div className="space-y-2">
            {groups.map((g) => (
              <div key={g.vehicleType} className="rounded-xl border border-line">
                <button
                  onClick={() => setOpen(open === g.vehicleType ? null : g.vehicleType)}
                  className="flex w-full items-center gap-3 px-4 py-3 text-left"
                >
                  <ChevronRight
                    size={16}
                    className={cn(
                      "shrink-0 text-muted transition",
                      open === g.vehicleType && "rotate-90",
                    )}
                  />
                  <span className="font-medium">{g.vehicleType}</span>
                  <span className="tabular ml-auto font-semibold">{g.fleet}</span>
                  <span className="tabular w-20 text-right text-sm text-muted">
                    {inrCompact(g.value)}
                  </span>
                </button>
                {open === g.vehicleType ? (
                  <ul className="border-t border-line">
                    {g.items.map((o) => (
                      <li key={o.id}>
                        <Link
                          href={`/opportunities/${o.id}`}
                          className="flex items-center gap-3 px-4 py-3 hover:bg-canvas"
                        >
                          <div className="min-w-0 flex-1">
                            <p className="truncate font-medium">{o.accountName}</p>
                            <p className="truncate text-[13px] text-muted">
                              {o.ownerName.split(" ")[0]} ·{" "}
                              {formatDate(o.expectedCloseDate)}
                            </p>
                          </div>
                          <Badge className={STAGE_MAP[o.stage as SalesStage].chip}>
                            {STAGE_MAP[o.stage as SalesStage].short}
                          </Badge>
                          <span className="tabular w-12 text-right font-semibold">
                            {o.fleetSize}
                          </span>
                        </Link>
                      </li>
                    ))}
                  </ul>
                ) : null}
              </div>
            ))}
          </div>
        )}
      </Sheet>
    </div>
  );
}

function FilterBar({
  filters,
  options,
  metric,
  setMetric,
}: {
  filters: OpportunityFilters;
  options: {
    cities: { id: string; name: string }[];
    vehicleTypes: { id: string; name: string }[];
    users: { id: string; name: string }[];
  };
  metric: "fleet" | "value";
  setMetric: (m: "fleet" | "value") => void;
}) {
  const router = useRouter();
  const [, startTransition] = React.useTransition();

  /** One `?key=a,b` parameter per filter — the shape the Pipeline uses. */
  function setParam(key: string, values: string[]) {
    const url = new URL(window.location.href);
    if (values.length) url.searchParams.set(key, values.join(","));
    else url.searchParams.delete(key);
    // A router navigation, not a full page load: the shell and the tab bar
    // stay put instead of the whole app being thrown away and rebuilt.
    startNavigation(url.pathname + url.search);
    startTransition(() => router.push(url.pathname + url.search, { scroll: false }));
  }

  const exportParams = new URLSearchParams();
  for (const [key, values] of [
    ["city", filters.cityIds],
    ["vehicle", filters.vehicleTypeIds],
    ["cat", filters.vehicleCategories],
    ["spoc", filters.ownerIds],
    ["stage", filters.stages],
  ] as const) {
    if (values?.length) exportParams.set(key, values.join(","));
  }
  const exportHref = `/api/export/forecast${exportParams.size ? `?${exportParams}` : ""}`;

  const asOptions = (rows: { id: string; name: string }[]) =>
    rows.map((r) => ({ value: r.id, label: r.name }));

  return (
    /* Two rows, not one scroller. As a single row these four controls came to
       528px on a 390px screen: the last one sat half off the edge looking
       broken, and a row wider than the screen stretches the layout viewport,
       which is what makes the fixed tab bar change width between pages. */
    <div className="mb-4 space-y-2">
      {/* Full width on a phone, a sized switch on desktop: a bordered bar
          stretched across a wide screen stops reading as a control. */}
      <div className="flex items-center gap-2">
        <Segmented
          label="Measure"
          className="min-w-0 flex-1 md:w-[220px] md:flex-none"
          value={metric}
          onChange={setMetric}
          options={[
            { value: "fleet", label: "Vehicles", icon: <Truck size={16} /> },
            { value: "value", label: "Value", icon: <IndianRupee size={16} /> },
          ]}
        />
        {/* Desktop only (Vivek, 15 Oct): a spreadsheet is a laptop job. The
            download carries the filters applied here. */}
        <a
          href={exportHref}
          className="ml-auto hidden h-11 shrink-0 items-center gap-2 rounded-xl border border-line bg-white px-3.5 text-sm font-medium text-muted hover:bg-canvas md:flex"
        >
          <Download size={16} /> Export
        </a>
      </div>
      {/* Every filter takes several answers (Vivek, 13 Oct): "Bangalore and
          Hyderabad", "Ultra E7 and E9", two deal owners' books together. */}
      <div className="grid grid-cols-2 gap-2">
        <MultiPicker
          title="City"
          allLabel="All cities"
          many="cities"
          className={FIELD}
          selected={filters.cityIds ?? []}
          onChange={(next) => setParam("city", next)}
          options={asOptions(options.cities)}
        />
        <MultiPicker
          title="Vehicle type"
          allLabel="All vehicles"
          many="vehicles"
          className={FIELD}
          selected={filters.vehicleTypeIds ?? []}
          onChange={(next) => setParam("vehicle", next)}
          options={asOptions(options.vehicleTypes)}
        />
        <MultiPicker
          title="Vehicle category"
          allLabel="All categories"
          many="categories"
          className={FIELD}
          selected={filters.vehicleCategories ?? []}
          onChange={(next) => setParam("cat", next)}
          options={VEHICLE_CATEGORIES.map((c) => ({ value: c.value, label: c.label }))}
        />
        <MultiPicker
          title="Deal owner"
          allLabel="All owners"
          many="owners"
          className={FIELD}
          selected={filters.ownerIds ?? []}
          onChange={(next) => setParam("spoc", next)}
          options={asOptions(options.users)}
        />
        <MultiPicker
          title="Stage"
          allLabel="All open stages"
          many="stages"
          className={FIELD}
          selected={filters.stages ?? []}
          onChange={(next) => setParam("stage", next)}
          options={STAGES.filter((s) => s.open).map((s) => ({
            value: s.value,
            label: s.label,
            dot: s.dot,
          }))}
          note="Closed deals are never in the forecast — won ones are in Wins."
        />
      </div>
    </div>
  );
}

/**
 * A filter that takes several answers: chips in the app's own sheet.
 *
 * Chips rather than a multi-select box: a native select sizes itself to its
 * longest option and stretches the layout viewport on a phone. Choices are
 * drafted in the sheet and applied once on Done, so picking three cities is
 * one page load, not three. Pick none for all of them.
 */
function MultiPicker({
  title,
  allLabel,
  many,
  options,
  selected,
  onChange,
  className,
  note,
}: {
  title: string;
  allLabel: string;
  /** "cities" — for the trigger's "3 cities". */
  many: string;
  options: { value: string; label: string; dot?: string }[];
  selected: string[];
  onChange: (next: string[]) => void;
  className?: string;
  note?: string;
}) {
  const [open, setOpen] = React.useState(false);
  const [draft, setDraft] = React.useState<string[]>(selected);

  // A fresh draft each time the sheet opens, from what is applied now.
  React.useEffect(() => {
    if (open) setDraft(selected);
  }, [open, selected]);

  // Only choices that still exist count — a switched-off city in an old link
  // must not read as "1 city" while filtering nothing.
  const known = selected.filter((v) => options.some((o) => o.value === v));
  const label =
    known.length === 0
      ? allLabel
      : known.length === 1
        ? (options.find((o) => o.value === known[0])?.label ?? allLabel)
        : `${known.length} ${many}`;

  function toggle(value: string) {
    setDraft((d) => (d.includes(value) ? d.filter((v) => v !== value) : [...d, value]));
  }

  function apply() {
    setOpen(false);
    const same =
      draft.length === selected.length && draft.every((v) => selected.includes(v));
    if (!same) onChange(draft);
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label={`${title}: ${label}`}
        className={cn(
          "flex items-center justify-between gap-1 border bg-white text-left",
          known.length
            ? "border-brand bg-brand-soft text-brand-ink"
            : "border-line text-ink",
          className,
        )}
      >
        <span className="truncate">{label}</span>
        <ChevronRight size={14} className="shrink-0 rotate-90 opacity-50" />
      </button>

      <Sheet open={open} onClose={apply} title={title}>
        <div className="flex flex-wrap gap-2">
          {options.map((o) => {
            const on = draft.includes(o.value);
            return (
              <button
                key={o.value}
                type="button"
                aria-pressed={on}
                onClick={() => toggle(o.value)}
                className={cn(
                  "flex h-10 items-center gap-2 rounded-full border px-3.5 text-[13px] font-semibold transition active:scale-[0.98]",
                  on
                    ? "border-brand bg-brand-soft text-brand-ink"
                    : "border-line bg-white text-muted",
                )}
              >
                {o.dot ? <span className={cn("h-2 w-2 rounded-full", o.dot)} /> : null}
                {o.label}
              </button>
            );
          })}
        </div>
        <p className="mt-3 text-[13px] text-muted">
          Pick as many as you like, or none for {allLabel.toLowerCase()}.
          {note ? ` ${note}` : ""}
        </p>
        <div className="mt-4 flex gap-2">
          <Button
            type="button"
            variant="secondary"
            disabled={!draft.length}
            onClick={() => setDraft([])}
          >
            Clear
          </Button>
          <Button type="button" variant="brand" className="flex-1" onClick={apply}>
            Done
          </Button>
        </div>
      </Sheet>
    </>
  );
}
