"use client";

import { Check, ChevronRight, Download, ListFilter, MapPin } from "lucide-react";
import Link from "next/link";
import * as React from "react";

import { Badge, Button, Segmented, Sheet } from "@/components/ui";
import { DeploymentGridView } from "@/components/deployments/grid";
import { groupByCity, groupByDueDate } from "@/lib/deployment-groups";
import { VEHICLE_CATEGORIES } from "@/lib/vehicle-categories";
import {
  DROP_REASONS,
  isClosedOut,
  stillToGo,
} from "@/lib/deployment-progress";
import type { Group } from "@/lib/deployment-groups";
import { showToast } from "@/lib/toast";
import { cn, daysUntil, formatDateCompact, num, todayInIndia } from "@/lib/utils";
import type { DropReason } from "@/db/schema";
import {
  dropVehicles,
  recordDeployment,
  restoreDroppedVehicles,
} from "@/server/actions";
import type { Deployment } from "@/server/queries";

/**
 * What ops has to put on the road.
 *
 * Every row answers the five questions in one line — which customer, which
 * vehicle, how many, which city, by when — and carries how many are already
 * out, because a fleet rarely goes in one trip. The count still to deploy is
 * the big figure on the left, so "how many" reads before anything else.
 *
 * Two ways through the same queue:
 *
 * - **By date** (the default) groups by urgency — overdue, this week, next
 *   week, then by month. It answers "what is late and what is next", which is
 *   the question someone opens this screen with.
 * - **By city** groups by place with a running total per city. It answers
 *   "what does Bangalore owe", which is how trucks are actually planned when
 *   a hub loads them.
 * - **By month** is the Forecast's grid applied to work already sold: city
 *   down the side, month across the top, vehicles in the cells. It answers
 *   "how many trucks land where, and when", which a list cannot show at all.
 *
 * Completed deployments drop to the bottom of the two lists rather than
 * disappearing, so "did we do that one" has an answer.
 *
 * Deals still at **Contracting** that have pencilled in a date appear here
 * too, marked "Expected". They are verbally agreed with paperwork in flight,
 * so a hub can plan weeks ahead instead of learning about a fleet the day it
 * is sold — but nothing is owed until the deal is won, and recording vehicles
 * against one is refused (`recordDeployment` checks the stage, not the page).
 */

type View = "date" | "city" | "month";

const VIEW_KEY = "moeving.deployments.view";

/** Sections drawn before "Show more". */
const SECTION_PAGE = 4;

export function DeploymentsBoard({
  deployments,
  cities,
  vehicleTypes,
  /** Ops must not reach a deal page; it carries the margin. */
  canOpenDeals,
}: {
  deployments: Deployment[];
  cities: { id: string; name: string }[];
  vehicleTypes: { id: string; name: string }[];
  canOpenDeals: boolean;
}) {
  const [cityIds, setCityIds] = React.useState<string[]>([]);
  const [vehicleIds, setVehicleIds] = React.useState<string[]>([]);
  const [categories, setCategories] = React.useState<string[]>([]);
  const [filtering, setFiltering] = React.useState(false);
  const [target, setTarget] = React.useState<Deployment | null>(null);
  const [view, setView] = React.useState<View>("date");
  // Sections are drawn a few at a time. Ops reads this top-down — what is
  // late, then this week — and 200 cards built at once is a second and a half
  // of a phone doing work nobody has scrolled to.
  const [sectionsShown, setSectionsShown] = React.useState(SECTION_PAGE);

  // Which grouping someone works in is a per-person habit, so it survives a
  // reload — the same rule the Pipeline's board/list choice follows.
  React.useEffect(() => {
    try {
      const saved = localStorage.getItem(VIEW_KEY);
      if (saved === "date" || saved === "city" || saved === "month") {
        setView(saved);
      }
    } catch {
      /* private mode — the default is fine */
    }
  }, []);

  function chooseView(next: View) {
    setView(next);
    try {
      localStorage.setItem(VIEW_KEY, next);
    } catch {
      /* ignored */
    }
  }

  const today = React.useMemo(() => todayInIndia(), []);

  const filtered = React.useMemo(() => {
    const has = (group: string[], v: string | null) =>
      group.length === 0 || (v !== null && group.includes(v));
    return deployments.filter(
      (d) =>
        has(cityIds, d.cityId) &&
        has(vehicleIds, d.vehicleTypeId) &&
        has(categories, d.vehicleCategory),
    );
  }, [deployments, cityIds, vehicleIds, categories]);

  // A deal is done once every vehicle is out OR dropped (deployment-progress).
  const outstanding = filtered.filter((d) => !isClosedOut(d));
  const done = filtered.filter(isClosedOut);

  const isOverdue = (d: Deployment) =>
    Boolean(d.deploymentDate && d.deploymentDate < today);
  const thisMonth = today.slice(0, 7);

  const totals = {
    vehicles: outstanding.reduce((s, d) => s + remaining(d), 0),
    thisMonth: outstanding
      .filter((d) => d.deploymentDate?.slice(0, 7) === thisMonth)
      .reduce((s, d) => s + remaining(d), 0),
    overdue: outstanding.filter(isOverdue).reduce((s, d) => s + remaining(d), 0),
  };

  const groups = React.useMemo<Group<Deployment>[]>(
    () =>
      view === "month"
        ? []
        : view === "city"
          ? groupByCity(outstanding)
          : groupByDueDate(outstanding, today),
    [outstanding, view, today],
  );

  React.useEffect(
    () => setSectionsShown(SECTION_PAGE),
    [view, cityIds, vehicleIds, categories],
  );

  const filterCount = cityIds.length + vehicleIds.length + categories.length;
  const exportParams = new URLSearchParams();
  if (cityIds.length) exportParams.set("city", cityIds.join(","));
  if (vehicleIds.length) exportParams.set("vehicle", vehicleIds.join(","));
  if (categories.length) exportParams.set("cat", categories.join(","));
  const exportQuery = exportParams.size ? `?${exportParams}` : "";
  const exportHref = `/api/export/deployments${exportQuery}`;
  const logHref = `/api/export/deployment-log${exportQuery}`;

  return (
    <div>
      <div className="mb-3 grid grid-cols-3 gap-2">
        <Tile label="To deploy" value={num(totals.vehicles)} />
        <Tile label="This month" value={num(totals.thisMonth)} />
        <Tile
          label="Overdue"
          value={num(totals.overdue)}
          tone={totals.overdue ? "bad" : undefined}
        />
      </div>

      {/* One row, and no text that grows: a control row wider than the screen
          stretches the layout viewport and takes the fixed tab bar with it. */}
      <div className="mb-3 flex items-center gap-2">
        <Segmented
          label="Group deployments by"
          className="min-w-0 flex-1"
          value={view}
          onChange={chooseView}
          options={[
            { value: "date", label: "By date" },
            { value: "city", label: "By city" },
            { value: "month", label: "By month" },
          ]}
        />
        <button
          onClick={() => setFiltering(true)}
          aria-label={
            filterCount ? `Filter — ${filterCount} applied` : "Filter"
          }
          className={cn(
            "relative flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border",
            filterCount
              ? "border-brand bg-brand-soft text-brand-ink"
              : "border-line bg-white text-muted",
          )}
        >
          <ListFilter size={18} />
          {filterCount ? (
            <span className="tabular absolute -right-1 -top-1 flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-brand px-1 text-[10px] font-bold text-white">
              {filterCount}
            </span>
          ) : null}
        </button>
        {/* Desktop only (Vivek, 15 Oct). Carries the filters applied here. */}
        <a
          href={exportHref}
          aria-label="Export to a spreadsheet"
          className="hidden h-12 shrink-0 items-center gap-2 rounded-xl border border-line bg-white px-3.5 text-sm font-medium text-muted hover:bg-canvas md:flex"
        >
          <Download size={16} /> Export
        </a>
        {/* Every Deployment ID: what went out or was dropped, when and why. */}
        <a
          href={logHref}
          aria-label="Export the deployment log to a spreadsheet"
          className="hidden h-12 shrink-0 items-center gap-2 rounded-xl border border-line bg-white px-3.5 text-sm font-medium text-muted hover:bg-canvas md:flex"
        >
          <Download size={16} /> Log
        </a>
      </div>

      {view === "month" ? (
        // The grid counts the vehicles still to send; deals with every truck
        // out sit in a Deployed box under it, as they do in the other views.
        <DeploymentGridView deployments={filtered} canOpenDeals={canOpenDeals} />
      ) : null}

      {view !== "month" && outstanding.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-line bg-white/60 px-6 py-12 text-center">
          <p className="font-semibold">Nothing waiting to be deployed</p>
          <p className="mt-1 text-sm text-muted">
            {deployments.length
              ? "Every won deal has its vehicles on the road."
              : "Deals appear here once they are marked Closed Won."}
          </p>
        </div>
      ) : null}

      {groups.slice(0, sectionsShown).map((g) => (
        <section key={g.key} className="mb-5">
          <div className="mb-2 flex items-baseline gap-2 px-1">
            <h2
              className={cn(
                "flex items-center gap-1.5 text-[13px] font-semibold uppercase tracking-wide",
                g.tone === "bad" ? "text-rose-700" : "text-muted",
              )}
            >
              {view === "city" ? (
                <MapPin size={13} className="shrink-0" aria-hidden="true" />
              ) : null}
              {g.label}
            </h2>
            <span
              className={cn(
                "h-px flex-1",
                g.tone === "bad" ? "bg-rose-200" : "bg-line",
              )}
            />
            {g.note ? (
              <span className="text-[12px] text-muted">{g.note}</span>
            ) : null}
            <span
              className={cn(
                "tabular text-[13px] font-semibold",
                g.tone === "bad" ? "text-rose-700" : "text-ink",
              )}
            >
              {num(g.rows.reduce((s, d) => s + remaining(d), 0))} veh
            </span>
          </div>
          <ul className="space-y-2">
            {g.rows.map((d) => (
              <Row
                key={d.id}
                d={d}
                overdue={isOverdue(d)}
                canOpenDeals={canOpenDeals}
                onRecord={() => setTarget(d)}
              />
            ))}
          </ul>
        </section>
      ))}

      {groups.length > sectionsShown ? (
        <button
          onClick={() => setSectionsShown((n) => n + SECTION_PAGE)}
          className="mb-5 h-12 w-full rounded-2xl border border-line bg-white text-[14px] font-semibold text-brand-ink active:bg-canvas"
        >
          Show more
          <span className="ml-1 font-normal text-muted">
            ({groups.length - sectionsShown} more{" "}
            {view === "city" ? "cities" : "periods"})
          </span>
        </button>
      ) : null}

      {view !== "month" && done.length ? (
        <section className="mb-5">
          <h2 className="mb-2 px-1 text-[13px] font-semibold uppercase tracking-wide text-muted">
            Deployed
          </h2>
          <ul className="space-y-2">
            {done.map((d) => (
              <Row
                key={d.id}
                d={d}
                overdue={false}
                canOpenDeals={canOpenDeals}
                onRecord={() => setTarget(d)}
              />
            ))}
          </ul>
        </section>
      ) : null}

      <RecordSheet
        target={target}
        onClose={() => setTarget(null)}
        onSaved={() => {
          setTarget(null);
        }}
      />

      <Sheet
        open={filtering}
        onClose={() => setFiltering(false)}
        title="Filter deployments"
        footer={
          <div className="flex gap-2">
            <Button
              type="button"
              variant="secondary"
              disabled={!filterCount}
              onClick={() => {
                setCityIds([]);
                setVehicleIds([]);
                setCategories([]);
              }}
            >
              Clear
            </Button>
            <Button
              type="button"
              variant="brand"
              className="flex-1"
              onClick={() => setFiltering(false)}
            >
              Show {outstanding.length + done.length}
            </Button>
          </div>
        }
      >
        <div className="space-y-5">
          <ChipGroup
            label="City"
            options={cities}
            selected={cityIds}
            onToggle={(id) =>
              setCityIds((v) =>
                v.includes(id) ? v.filter((x) => x !== id) : [...v, id],
              )
            }
          />
          <ChipGroup
            label="Vehicle category"
            options={VEHICLE_CATEGORIES.map((c) => ({ id: c.value, name: c.label }))}
            selected={categories}
            onToggle={(id) =>
              setCategories((v) =>
                v.includes(id) ? v.filter((x) => x !== id) : [...v, id],
              )
            }
          />
          <ChipGroup
            label="Vehicle type"
            options={vehicleTypes}
            selected={vehicleIds}
            onToggle={(id) =>
              setVehicleIds((v) =>
                v.includes(id) ? v.filter((x) => x !== id) : [...v, id],
              )
            }
          />
        </div>
      </Sheet>
    </div>
  );
}

/** Still to send: sold, minus out, minus dropped. */
const remaining = (d: Deployment) => stillToGo(d);

/**
 * "in 3 days" / "6 days late" — the bit a date alone makes you work out.
 *
 * Only while it is worth working out: past a month the section heading has
 * already said which month, and "in 70 days" is a number nobody acts on.
 */
function dueNote(date: string | null) {
  const days = daysUntil(date);
  if (days === null) return null;
  if (days < 0) return `${Math.abs(days)} ${Math.abs(days) === 1 ? "day" : "days"} late`;
  if (days === 0) return "today";
  if (days === 1) return "tomorrow";
  return days <= 30 ? `in ${days} days` : null;
}

function Row({
  d,
  overdue,
  canOpenDeals,
  onRecord,
}: {
  d: Deployment;
  overdue: boolean;
  canOpenDeals: boolean;
  onRecord: () => void;
}) {
  const left = remaining(d);
  const complete = left <= 0;
  const started =
    (d.vehiclesDeployed > 0 || d.vehiclesDropped > 0) && !complete;
  const note = dueNote(d.deploymentDate);

  const head = (
    <div className="flex items-start gap-3">
      {/* How many still to put out: the first thing ops needs off this row. */}
      <div
        className={cn(
          "flex h-[52px] w-[52px] shrink-0 flex-col items-center justify-center rounded-xl",
          complete
            ? "bg-emerald-50 text-emerald-700"
            : d.isExpected
              ? "bg-violet-50 text-violet-700"
              : overdue
                ? "bg-rose-50 text-rose-700"
                : started
                  ? "bg-amber-50 text-amber-800"
                  : "bg-brand-soft text-brand-ink",
        )}
      >
        {complete ? (
          <Check size={22} strokeWidth={2.6} />
        ) : (
          <>
            <span className="tabular text-[21px] font-bold leading-none">
              {left}
            </span>
            <span className="mt-0.5 text-[9px] font-bold uppercase tracking-wider">
              left
            </span>
          </>
        )}
      </div>

      <div className="min-w-0 flex-1">
        <p className="flex items-baseline gap-1.5 text-[16px] font-semibold leading-tight">
          <span className="truncate">{d.accountName}</span>
          {d.isExpected ? (
            <span className="shrink-0 rounded bg-violet-50 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-violet-700">
              Expected
            </span>
          ) : null}
          {d.isRepeat ? (
            <span className="shrink-0 rounded bg-teal-50 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-teal-700">
              Repeat
            </span>
          ) : null}
        </p>
        <p className="mt-0.5 truncate text-[13.5px] font-semibold">
          {d.fleetSize} × {d.vehicleType ?? "—"}
        </p>
        <p className="mt-0.5 truncate text-[12.5px] text-muted">
          {d.city ?? "No city"} · {d.ownerName.split(" ")[0]}
        </p>
        {started ? (
          <div className="mt-1.5 flex items-center gap-2">
            <span
              className="block h-1.5 w-[56px] shrink-0 overflow-hidden rounded-full bg-line"
              aria-hidden="true"
            >
              <span
                className="block h-1.5 rounded-full bg-amber-500"
                style={{
                  width: `${Math.round((d.vehiclesDeployed / d.fleetSize) * 56)}px`,
                }}
              />
            </span>
            <span className="tabular shrink-0 text-[11.5px] font-semibold text-amber-800">
              {d.vehiclesDeployed}/{d.fleetSize} out
              {d.vehiclesDropped ? (
                <span className="text-rose-700"> · {d.vehiclesDropped} dropped</span>
              ) : null}
            </span>
          </div>
        ) : null}
      </div>

      <div className="shrink-0 text-right">
        <p
          className={cn(
            "tabular text-[13.5px] font-bold",
            overdue ? "text-rose-700" : "text-ink",
          )}
        >
          {d.deploymentDate ? formatDateCompact(d.deploymentDate) : "No date"}
        </p>
        {note ? (
          <p
            className={cn(
              "mt-0.5 text-[11px] font-semibold",
              overdue ? "text-rose-700" : "text-muted",
            )}
          >
            {note}
          </p>
        ) : null}
        {complete ? (
          d.vehiclesDropped ? (
            <Badge className="mt-1 bg-slate-100 text-slate-700">
              {d.vehiclesDeployed} out · {d.vehiclesDropped} dropped
            </Badge>
          ) : (
            <Badge className="mt-1 bg-emerald-100 text-emerald-800">
              All out
            </Badge>
          )
        ) : null}
      </div>
    </div>
  );

  // The card IS the action. It used to carry a full-width "Record
  // deployment" bar underneath — 56px of identical chrome repeated down the
  // whole list for the one thing this page exists to do. Tapping the row does
  // it now, and sales keep a rail on the right for the deal behind it.
  return (
    <li className="flex items-stretch overflow-hidden rounded-2xl border border-line bg-white">
      <button
        onClick={onRecord}
        aria-label={`Record deployment for ${d.accountName}`}
        className="min-w-0 flex-1 p-3.5 text-left transition active:bg-canvas"
      >
        {head}
      </button>
      {canOpenDeals ? (
        <Link
          href={`/opportunities/${d.id}`}
          aria-label={`Open the ${d.accountName} deal`}
          className="flex w-11 shrink-0 items-center justify-center border-l border-line text-muted active:bg-canvas"
        >
          <ChevronRight size={18} />
        </Link>
      ) : null}
    </li>
  );
}

/**
 * How many went out — and, behind a second button, how many never will.
 *
 * Dropping is for sold vehicles that fell through (no truck, no driver, no
 * charger, or the customer no longer wants them). The deal keeps its sold
 * fleet; the dropped ones stop counting as owed, and the deal leaves the queue
 * once out + dropped covers it.
 */
function RecordSheet({
  target,
  onClose,
  onSaved,
}: {
  target: Deployment | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [mode, setMode] = React.useState<"record" | "drop">("record");
  const [count, setCount] = React.useState("");
  const [dropCount, setDropCount] = React.useState("");
  const [reason, setReason] = React.useState<DropReason | null>(null);
  const [note, setNote] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  const [pending, startTransition] = React.useTransition();

  React.useEffect(() => {
    if (!target) return;
    setMode("record");
    setCount(String(target.vehiclesDeployed));
    setDropCount(String(stillToGo(target)));
    setReason(null);
    setNote("");
    setError(null);
  }, [target]);

  if (!target) return null;
  const n = Number(count || 0);
  // What can be on the road: the fleet, less anything dropped.
  const maxOut = target.fleetSize - target.vehiclesDropped;
  const left = stillToGo(target);
  const summary = (
    <p className="-mt-1 mb-4 text-sm text-muted">
      <strong>{target.accountName}</strong> · {target.city ?? "No city"} ·{" "}
      {target.fleetSize} × {target.vehicleType ?? "—"}
    </p>
  );

  // An unwon deal has nothing to record against. `recordDeployment` refuses it
  // at the server too; this is so ops reads a sentence rather than an error.
  if (target.isExpected) {
    return (
      <Sheet open onClose={onClose} title="Not won yet">
        {summary}
        <p className="rounded-xl bg-violet-50 px-4 py-3 text-[13.5px] text-violet-900">
          This deal is at Contracting — verbally agreed, paperwork still in
          flight. It is here so you can plan for{" "}
          <strong>
            {target.deploymentDate
              ? formatDateCompact(target.deploymentDate)
              : "the expected date"}
          </strong>
          , but nothing is owed until it is won. Vehicles can be recorded
          against it the moment the deal is marked Closed Won.
        </p>
      </Sheet>
    );
  }

  function save() {
    if (!target) return;
    setError(null);
    startTransition(async () => {
      const result = await recordDeployment(target.id, n);
      if (!result.ok) return setError(result.error);
      showToast(`${target.accountName}: ${n} of ${target.fleetSize} on the road`);
      onSaved();
    });
  }

  const d = Number(dropCount || 0);
  function drop() {
    if (!target) return;
    setError(null);
    startTransition(async () => {
      const result = await dropVehicles(target.id, {
        vehicles: d,
        reason,
        note: note.trim() || null,
      });
      if (!result.ok) return setError(result.error);
      showToast(`${target.accountName}: ${d} ${d === 1 ? "vehicle" : "vehicles"} dropped`);
      onSaved();
    });
  }

  function restore() {
    if (!target) return;
    setError(null);
    startTransition(async () => {
      const result = await restoreDroppedVehicles(target.id);
      if (!result.ok) return setError(result.error);
      showToast(`${target.accountName}: dropped vehicles are back in the queue`);
      onSaved();
    });
  }

  const errorBox = error ? (
    <p role="alert" className="mt-3 rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700">
      {error}
    </p>
  ) : null;

  if (mode === "drop") {
    return (
      <Sheet
        open
        onClose={onClose}
        title="Vehicles not being deployed"
        footer={
          <div className="flex gap-2">
            <Button
              type="button"
              variant="secondary"
              size="lg"
              disabled={pending}
              onClick={() => {
                setError(null);
                setMode("record");
              }}
            >
              Back
            </Button>
            <Button
              type="button"
              variant="brand"
              size="lg"
              className="flex-1"
              disabled={pending || !reason || d < 1}
              onClick={drop}
            >
              {pending
                ? "Saving…"
                : `Drop ${d || ""} ${d === 1 ? "vehicle" : "vehicles"}`}
            </Button>
          </div>
        }
      >
        {summary}
        <p className="mb-1.5 text-[13px] font-medium tracking-tight text-muted">
          How many will not be deployed?
        </p>
        <Stepper
          value={dropCount}
          onChange={setDropCount}
          min={1}
          max={left}
          label="Vehicles to drop"
        />
        <p className="mt-1.5 text-[12px] text-muted">
          {left} still to go. The deal stays sold at {target.fleetSize}; these
          stop counting as owed.
        </p>

        <p className="mb-2 mt-4 text-[13px] font-medium tracking-tight text-muted">
          Why?
        </p>
        <div className="flex flex-wrap gap-2">
          {DROP_REASONS.map((r) => (
            <button
              key={r.value}
              type="button"
              onClick={() => setReason(r.value)}
              aria-pressed={reason === r.value}
              className={cn(
                "min-h-10 rounded-full border px-3.5 py-2 text-left text-[13px] font-semibold transition",
                reason === r.value
                  ? "border-brand bg-brand-soft text-brand-ink"
                  : "border-line bg-white text-muted",
              )}
            >
              {r.label}
            </button>
          ))}
        </div>

        <label className="mt-4 block">
          <span className="mb-1.5 block text-[13px] font-medium tracking-tight text-muted">
            {reason === "other" ? "What happened? (required)" : "Note (optional)"}
          </span>
          <textarea
            value={note}
            onChange={(e) => setNote(e.target.value)}
            rows={2}
            className="w-full rounded-xl border border-line bg-white px-3 py-2 text-[15px] focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/60"
          />
        </label>
        {errorBox}
      </Sheet>
    );
  }

  return (
    <Sheet
      open
      onClose={onClose}
      title="Record deployment"
      footer={
        <Button
          type="button"
          variant="brand"
          size="lg"
          className="w-full"
          disabled={pending}
          onClick={save}
        >
          {pending ? "Saving…" : "Save"}
        </Button>
      }
    >
      {summary}

      <p className="mb-1.5 text-[13px] font-medium tracking-tight text-muted">
        How many vehicles are on the road?
      </p>
      <Stepper
        value={count}
        onChange={setCount}
        min={0}
        max={maxOut}
        label="Vehicles deployed"
      />
      <p className="mt-1.5 text-[12px] text-muted">
        of {target.fleetSize} in this deal
        {target.vehiclesDropped ? ` (${target.vehiclesDropped} dropped)` : ""}.
        Partial deployments are fine — put in what is actually out.
      </p>

      <button
        type="button"
        onClick={() => setCount(String(maxOut))}
        className="mt-3 h-11 w-full rounded-xl border border-line text-sm font-semibold text-brand-ink active:bg-canvas"
      >
        All {maxOut} are out
      </button>

      {left > 0 ? (
        <button
          type="button"
          onClick={() => {
            setError(null);
            setMode("drop");
          }}
          className="mt-2 h-11 w-full rounded-xl border border-rose-200 text-sm font-semibold text-rose-700 active:bg-rose-50"
        >
          Some vehicles won’t be deployed
        </button>
      ) : null}

      {target.vehiclesDropped ? (
        <div className="mt-3 flex items-center gap-3 rounded-xl bg-slate-50 px-3.5 py-2.5 text-[13px]">
          <span className="flex-1 text-slate-700">
            {target.vehiclesDropped} dropped — not counted as owed.
          </span>
          <button
            type="button"
            disabled={pending}
            onClick={restore}
            className="h-10 shrink-0 rounded-lg px-2 font-semibold text-brand-ink active:bg-canvas"
          >
            Restore
          </button>
        </div>
      ) : null}

      {errorBox}
    </Sheet>
  );
}

/** − [ n ] + for a vehicle count, clamped to what the deal allows. */
function Stepper({
  value,
  onChange,
  min,
  max,
  label,
}: {
  value: string;
  onChange: (v: string) => void;
  min: number;
  max: number;
  label: string;
}) {
  const n = Number(value || 0);
  return (
    <div className="flex h-12 items-center rounded-xl border border-line bg-white focus-within:border-brand focus-within:ring-2 focus-within:ring-brand/60">
      <button
        type="button"
        onClick={() => onChange(String(Math.max(min, n - 1)))}
        className="h-full w-12 rounded-l-xl text-xl text-muted active:bg-canvas"
        aria-label="One fewer"
      >
        −
      </button>
      <input
        inputMode="numeric"
        aria-label={label}
        value={value}
        onChange={(e) => onChange(e.target.value.replace(/\D/g, ""))}
        className="tabular w-full border-0 bg-transparent text-center text-lg font-semibold focus:outline-none"
      />
      <button
        type="button"
        onClick={() => onChange(String(Math.min(max, n + 1)))}
        className="h-full w-12 rounded-r-xl text-xl text-muted active:bg-canvas"
        aria-label="One more"
      >
        +
      </button>
    </div>
  );
}

function Tile({
  label,
  value,
  tone,
}: {
  label: string;
  value: string;
  tone?: "bad";
}) {
  return (
    <div
      className={cn(
        "rounded-2xl border border-line bg-white px-3 py-2.5",
        tone === "bad" && "border-rose-200 bg-rose-50",
      )}
    >
      <p
        className={cn(
          "tabular text-[20px] font-bold leading-none",
          tone === "bad" && "text-rose-700",
        )}
      >
        {value}
      </p>
      <p className="mt-1 text-[11px] leading-tight text-muted">{label}</p>
    </div>
  );
}

function ChipGroup({
  label,
  options,
  selected,
  onToggle,
}: {
  label: string;
  options: { id: string; name: string }[];
  selected: string[];
  onToggle: (id: string) => void;
}) {
  if (!options.length) return null;
  return (
    <div>
      <div className="mb-2 flex items-baseline gap-2">
        <p className="text-[13px] font-semibold">{label}</p>
        <p className="text-[12px] text-muted">
          {selected.length ? `${selected.length} selected` : "All"}
        </p>
      </div>
      <div className="flex flex-wrap gap-2">
        {options.map((o) => {
          const on = selected.includes(o.id);
          return (
            <button
              key={o.id}
              type="button"
              onClick={() => onToggle(o.id)}
              aria-pressed={on}
              className={cn(
                "h-10 rounded-full border px-3.5 text-[13px] font-semibold transition",
                on
                  ? "border-brand bg-brand-soft text-brand-ink"
                  : "border-line bg-white text-muted",
              )}
            >
              {o.name}
            </button>
          );
        })}
      </div>
    </div>
  );
}
