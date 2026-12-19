import { AlertCircle, ArrowRight, Check } from "lucide-react";
import Link from "next/link";

import type { DeployBoard } from "@/lib/demand";
import { monthEndLabel, planVsActual, type PlanBar, type Status } from "@/lib/fleet-plan";
import { cn, formatDateTimeInIndia, num } from "@/lib/utils";
import { getFleet, getPlan } from "@/server/fleet";

/**
 * Plan vs actual (Vivek, Dec 2026): one bar per vehicle category against the
 * goal, with the month-end targets as ticks, then what sales still has to find
 * and what procurement and ops have to cover. Server-rendered like the rest
 * of the page; the bars are plain boxes, their exact numbers written beside
 * them and in each box's title.
 */
export async function PlanSection({
  organizationId,
  board,
  today,
  demandHref,
}: {
  organizationId: string;
  board: DeployBoard;
  today: string;
  demandHref: string;
}) {
  const [fleet, plan] = await Promise.all([
    getFleet(organizationId),
    getPlan(organizationId, `${today.slice(0, 7)}-01`),
  ]);
  const view = planVsActual({
    inventory: fleet,
    plan,
    ready: { "1t": board.ready["1t"], "1_7t": board.ready["1_7t"], hcv: board.ready.hcv },
    next: { "1t": board.next["1t"], "1_7t": board.next["1_7t"], hcv: board.next.hcv },
    today,
  });

  if (!view.hasPlan) {
    return (
      <div className="rounded-[16px] border border-line bg-white px-5 py-10 text-center">
        <p className="text-[15px] font-semibold">The plan has not been set up yet</p>
        <p className="mx-auto mt-1 max-w-md text-[13.5px] text-muted">
          Month-end targets are entered in the CRM under Admin → Fleet &amp; plan. Until then, see{" "}
          <Link href={demandHref} className="font-medium text-brand-ink underline">
            live demand
          </Link>
          .
        </p>
      </div>
    );
  }

  const latest = fleet.reduce<Date | null>((a, r) => (!a || r.updatedAt > a ? r.updatedAt : a), null);
  const totalToFind = view.sales.reduce((s, r) => s + r.toFind, 0);
  const totalAfterNext = view.sales.reduce((s, r) => s + r.afterNext, 0);
  const totalNoVehicle = view.supply.reduce((s, r) => s + r.noVehicle, 0);
  const idleUnused = view.supply.filter((r) => r.idleUnused > 0);
  const goal = view.bars[0]!;

  return (
    <div className="space-y-4">
      <section aria-label="Progress to target" className="rounded-[16px] border border-line bg-white p-4 md:p-6">
        <div className="mb-5 flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-[17px] font-bold tracking-tight md:text-[19px]">
            {num(goal.target)} vehicles on the road by {monthEndLabel(view.goalMonth!)}
          </h2>
          <p className="text-[12.5px] text-muted">
            {view.hasFleet
              ? `Fleet counts updated ${latest ? formatDateTimeInIndia(latest) : "—"}`
              : "Fleet counts not entered yet — deployed shows 0"}
          </p>
        </div>
        <Legend />
        <div className="mt-4 divide-y divide-line/70">
          {view.bars.map((b, i) => (
            <BarRow key={b.key} bar={b} lead={i === 0} />
          ))}
        </div>
      </section>

      <div className="grid gap-4 md:grid-cols-2">
        <section aria-label="For sales" className="rounded-[16px] border border-line bg-white p-4 md:p-6">
          <p className="text-[12px] font-semibold uppercase tracking-wide text-muted">For sales</p>
          <h3 className="mt-1 text-[19px] font-bold">Demand still to find: {num(totalToFind)}</h3>
          <p className="mt-1 text-[13.5px] text-muted">
            Target minus deployed minus signed.{" "}
            {totalToFind ? `If every negotiation closes, ${num(totalAfterNext)} are still missing.` : ""}
          </p>
          <MiniTable
            head={["Type", "Still to find", "After negotiation"]}
            rows={view.sales.map((r) => [r.label, num(r.toFind), num(r.afterNext)])}
            strong={1}
          />
        </section>

        <section aria-label="For procurement and ops" className="rounded-[16px] border border-line bg-white p-4 md:p-6">
          <p className="text-[12px] font-semibold uppercase tracking-wide text-muted">For procurement &amp; ops</p>
          <h3 className="mt-1 text-[19px] font-bold">Signed demand with no vehicle: {num(totalNoVehicle)}</h3>
          <p className="mt-1 text-[13.5px] text-muted">
            Signed demand minus vehicles already set aside for it, minus idle vehicles.
          </p>
          <MiniTable
            head={["Type", "Idle today", "No vehicle", `Arriving by ${monthEndLabel(view.goalMonth!)}`]}
            rows={view.supply.map((r) => [r.label, num(r.idle), num(r.noVehicle), num(r.arriving)])}
            strong={2}
          />
          {idleUnused.length ? (
            <p className="mt-3 text-[13px] text-muted">
              {idleUnused.map((r) => `${num(r.idleUnused)} × ${r.label}`).join(", ")}{" "}
              {idleUnused.reduce((s, r) => s + r.idleUnused, 0) === 1 ? "is" : "are"} idle with no demand
              — sales should place those first.
            </p>
          ) : null}
        </section>
      </div>

      <section aria-label="Month ends" className="overflow-x-auto rounded-[16px] border border-line bg-white">
        <table className="w-full min-w-[560px] border-collapse text-[14px]">
          <thead>
            <tr className="border-b border-line bg-canvas/60 text-[12px] uppercase tracking-wide text-muted">
              <th scope="col" className="px-5 py-3 text-left font-semibold">Month end</th>
              <th scope="col" className="px-5 py-3 text-right font-semibold">Target</th>
              <th scope="col" className="px-5 py-3 text-right font-semibold">Actual today</th>
              <th scope="col" className="px-5 py-3 text-right font-semibold">Gap</th>
              <th scope="col" className="px-5 py-3 text-right font-semibold">Days left</th>
            </tr>
          </thead>
          <tbody>
            {view.months.map((m) => (
              <tr key={m.month} className="border-b border-line last:border-0">
                <th scope="row" className="px-5 py-3 text-left font-semibold">{m.label}</th>
                <td className="tabular px-5 py-3 text-right">{num(m.target)}</td>
                <td className="tabular px-5 py-3 text-right font-bold">{num(m.actual)}</td>
                <td
                  className={cn(
                    "px-5 py-3 text-right font-semibold",
                    m.gap > 0 ? "text-orange-800" : "text-brand-ink",
                  )}
                >
                  {m.gap > 0 ? `${num(m.gap)} short` : "Covered"}
                </td>
                <td className="tabular px-5 py-3 text-right text-muted">{m.daysLeft}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </div>
  );
}

/* ------------------------------------------------------------------- pieces */

const DEPLOYED = "#1d6b3e";
const SIGNED = "#4fb87a";

function Legend() {
  return (
    <div className="flex flex-wrap gap-x-5 gap-y-2 text-[12.5px] text-muted">
      <span className="flex items-center gap-2">
        <span className="h-2.5 w-3.5 rounded-[3px]" style={{ background: DEPLOYED }} aria-hidden="true" />
        Deployed
      </span>
      <span className="flex items-center gap-2">
        <span className="h-2.5 w-3.5 rounded-[3px]" style={{ background: SIGNED }} aria-hidden="true" />
        Signed demand, not yet deployed
      </span>
      <span className="flex items-center gap-2">
        <span className="h-2.5 w-3.5 rounded-[3px] border-[1.5px] border-dashed border-muted" aria-hidden="true" />
        In negotiation
      </span>
      <span className="flex items-center gap-2">
        <span className="h-3.5 w-0.5 bg-ink" aria-hidden="true" />
        Month-end target
      </span>
    </div>
  );
}

function BarRow({ bar: b, lead }: { bar: PlanBar; lead: boolean }) {
  const scale = Math.max(b.target, 1);
  const pct = (n: number) => `${Math.min((n / scale) * 100, 100)}%`;
  const ticks = b.ticks.filter((t) => t.target > 0);
  return (
    <div className="grid gap-3 py-4 first:pt-0 last:pb-0 md:grid-cols-[140px_minmax(0,1fr)_220px] md:items-center md:gap-6">
      <div className="flex items-baseline justify-between md:block">
        <p className={cn("font-bold", lead ? "text-[17px]" : "text-[15px]")}>{b.label}</p>
        <p className="text-[13px] text-muted">Target {num(b.target)}</p>
      </div>

      <div>
        <div className="relative h-4 text-[11px] text-muted" aria-hidden="true">
          {ticks.map((t) => (
            <span
              key={t.month}
              className="absolute whitespace-nowrap"
              style={{ left: pct(t.target), transform: t.target >= b.target ? "translateX(-100%)" : "translateX(-50%)" }}
            >
              {t.label} {num(t.target)}
            </span>
          ))}
        </div>
        <div
          className="relative mt-1 h-7 rounded-md bg-canvas"
          role="img"
          aria-label={`${b.label}: ${b.deployed} deployed, ${b.ready} signed, ${b.next} in negotiation, against a target of ${b.target}`}
        >
          {b.next ? (
            <div
              title={`${b.next} in negotiation`}
              className="absolute inset-y-0 left-0 rounded-md border-[1.5px] border-dashed border-muted/70"
              style={{ width: pct(b.actual + b.next) }}
            />
          ) : null}
          <div className="absolute inset-y-0 left-0 flex gap-0.5" style={{ width: pct(b.actual) }}>
            {b.deployed ? (
              <div title={`${b.deployed} deployed`} className="h-full rounded" style={{ background: DEPLOYED, flex: b.deployed }} />
            ) : null}
            {b.ready ? (
              <div title={`${b.ready} signed, not yet deployed`} className="h-full rounded" style={{ background: SIGNED, flex: b.ready }} />
            ) : null}
          </div>
          {ticks.map((t) => (
            <span
              key={t.month}
              className="absolute -inset-y-1 -ml-px w-0.5 bg-ink"
              style={{ left: pct(t.target) }}
              aria-hidden="true"
            />
          ))}
        </div>
        <p className="mt-1.5 text-[12.5px] text-muted">
          <strong className="text-ink">{num(b.deployed)}</strong> deployed ·{" "}
          <strong className="text-ink">{num(b.ready)}</strong> signed ·{" "}
          <strong className="text-ink">+{num(b.next)}</strong> negotiating
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 md:flex-col md:items-start">
        <p className="tabular text-[24px] font-bold tracking-tight">
          {num(b.actual)} <span className="text-[14px] font-medium text-muted">/ {num(b.target)}</span>
        </p>
        {b.status ? <StatusChip status={b.status} /> : null}
        {b.gapNote ? <p className="w-full text-[12.5px] text-muted">{b.gapNote}</p> : null}
      </div>
    </div>
  );
}

function StatusChip({ status }: { status: Status }) {
  const tone = {
    covered: "bg-brand-soft text-brand-ink",
    ahead: "bg-brand-soft text-brand-ink",
    pace: "bg-sky-50 text-sky-900",
    behind: "bg-orange-50 text-orange-900",
  }[status.kind];
  const Icon = status.kind === "behind" ? AlertCircle : status.kind === "pace" ? ArrowRight : Check;
  return (
    <span className={cn("inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[12.5px] font-semibold", tone)}>
      <Icon className="size-3.5" aria-hidden="true" />
      {status.label}
    </span>
  );
}

function MiniTable({ head, rows, strong }: { head: string[]; rows: string[][]; strong: number }) {
  return (
    <table className="mt-3 w-full border-collapse text-[14px]">
      <thead>
        <tr className="border-b border-line text-[12px] text-muted">
          {head.map((h, i) => (
            <th key={h} scope="col" className={cn("py-2 font-semibold", i === 0 ? "text-left" : "text-right")}>
              {h}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r[0]} className="border-b border-line/70 last:border-0">
            {r.map((cell, i) =>
              i === 0 ? (
                <th key={i} scope="row" className="py-2 text-left font-medium">{cell}</th>
              ) : (
                <td key={i} className={cn("tabular py-2 text-right", i === strong && "font-bold")}>
                  {cell}
                </td>
              ),
            )}
          </tr>
        ))}
      </tbody>
    </table>
  );
}
