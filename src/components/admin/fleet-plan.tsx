"use client";

import { useRouter } from "next/navigation";
import * as React from "react";

import { Button } from "@/components/ui";
import { Card } from "@/components/ui-server";
import { CATS, monthEndLabel, type Cat } from "@/lib/fleet-plan";
import { showToast } from "@/lib/toast";
import { cn } from "@/lib/utils";
import { saveFleetAndPlan } from "@/server/fleet-actions";

type FleetCell = { owned: string; deployed: string; assigned: string };
type PlanCell = { target: string; arriving: string };

export type FleetPlanProps = {
  cities: { id: string; name: string }[];
  months: string[];
  fleet: { cityId: string; category: Cat; owned: number; deployed: number; assigned: number }[];
  plan: { month: string; category: Cat; target: number | null; arriving: number | null }[];
  lastSaved: string | null;
};

const toNum = (s: string) => (s.trim() === "" ? 0 : Number(s));
const toNullable = (s: string) => (s.trim() === "" ? null : Number(s));
const str = (n: number | null | undefined) => (n === null || n === undefined ? "" : String(n));

/**
 * Admin → Fleet & plan. One screen, one Save: the fleet by city and vehicle
 * category, then the month-end plan. Blank counts as zero in the fleet and as
 * "no target" in the plan.
 */
export function FleetPlanForm({ cities, months, fleet, plan, lastSaved }: FleetPlanProps) {
  const router = useRouter();
  const [saving, startSaving] = React.useTransition();
  const [error, setError] = React.useState<string | null>(null);

  const initialFleet = React.useMemo(() => {
    const m: Record<string, FleetCell> = {};
    for (const c of cities)
      for (const cat of CATS) {
        const r = fleet.find((f) => f.cityId === c.id && f.category === cat.key);
        m[`${c.id}|${cat.key}`] = { owned: str(r?.owned || null), deployed: str(r?.deployed || null), assigned: str(r?.assigned || null) };
      }
    return m;
  }, [cities, fleet]);
  const initialPlan = React.useMemo(() => {
    const m: Record<string, PlanCell> = {};
    for (const mo of months)
      for (const cat of CATS) {
        const r = plan.find((p) => p.month === mo && p.category === cat.key);
        m[`${mo}|${cat.key}`] = { target: str(r?.target), arriving: str(r?.arriving) };
      }
    return m;
  }, [months, plan]);

  const [cells, setCells] = React.useState(initialFleet);
  const [planCells, setPlanCells] = React.useState(initialPlan);
  React.useEffect(() => setCells(initialFleet), [initialFleet]);
  React.useEffect(() => setPlanCells(initialPlan), [initialPlan]);

  const setFleet = (key: string, field: keyof FleetCell, v: string) =>
    setCells((s) => ({ ...s, [key]: { ...s[key]!, [field]: v } }));
  const setPlan = (key: string, field: keyof PlanCell, v: string) =>
    setPlanCells((s) => ({ ...s, [key]: { ...s[key]!, [field]: v } }));

  const idleOf = (c: FleetCell) => toNum(c.owned) - toNum(c.deployed) - toNum(c.assigned);
  const totals = Object.values(cells).reduce(
    (t, c) => ({
      owned: t.owned + toNum(c.owned),
      deployed: t.deployed + toNum(c.deployed),
      assigned: t.assigned + toNum(c.assigned),
      idle: t.idle + Math.max(0, idleOf(c)),
    }),
    { owned: 0, deployed: 0, assigned: 0, idle: 0 },
  );

  function save() {
    setError(null);
    const payload = {
      fleet: Object.entries(cells).map(([key, c]) => {
        const [cityId, category] = key.split("|") as [string, Cat];
        return { cityId, category, owned: toNum(c.owned), deployed: toNum(c.deployed), assigned: toNum(c.assigned) };
      }),
      plan: Object.entries(planCells).map(([key, c]) => {
        const [month, category] = key.split("|") as [string, Cat];
        return { month, category, target: toNullable(c.target), arriving: toNullable(c.arriving) };
      }),
    };
    startSaving(async () => {
      const result = await saveFleetAndPlan(payload);
      if (!result.ok) return setError(result.error);
      showToast("Fleet & plan saved");
      router.refresh();
    });
  }

  const saveBar = (
    <div className="flex flex-wrap items-center justify-end gap-3">
      {error ? <p role="alert" className="mr-auto text-[13px] font-medium text-rose-700">{error}</p> : null}
      {lastSaved ? <span className="text-[13px] text-muted">{lastSaved}</span> : null}
      <Button variant="brand" onClick={save} disabled={saving}>
        {saving ? "Saving…" : "Save"}
      </Button>
    </div>
  );

  return (
    <div className="space-y-4">
      {saveBar}

      <Card className="overflow-hidden">
        <div className="px-4 pt-4 pb-2">
          <h2 className="text-[15px] font-semibold">Fleet today</h2>
          <p className="text-[13px] text-muted">
            Vehicles you own, by city. &ldquo;Needs demand&rdquo; is worked out: owned − deployed − waiting.
          </p>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[640px] border-collapse text-[14px]">
            <thead>
              <tr className="border-b border-line text-[12px] text-muted">
                <th scope="col" className="px-4 py-2.5 text-left font-semibold">City</th>
                <th scope="col" className="px-2 py-2.5 text-left font-semibold">Type</th>
                <th scope="col" className="px-2 py-2.5 text-right font-semibold">Owned</th>
                <th scope="col" className="px-2 py-2.5 text-right font-semibold">Deployed</th>
                <th scope="col" className="px-2 py-2.5 text-right font-semibold">Client waiting</th>
                <th scope="col" className="px-4 py-2.5 text-right font-semibold">Needs demand</th>
              </tr>
            </thead>
            <tbody>
              {cities.map((city) =>
                CATS.map((cat, i) => {
                  const key = `${city.id}|${cat.key}`;
                  const c = cells[key]!;
                  const idle = idleOf(c);
                  return (
                    <tr key={key} className={cn("border-line", i === CATS.length - 1 && "border-b")}>
                      <th scope="row" className="px-4 py-1.5 text-left font-semibold">
                        {i === 0 ? city.name : <span className="sr-only">{city.name}</span>}
                      </th>
                      <td className="px-2 py-1.5 text-muted">{cat.label}</td>
                      {(["owned", "deployed", "assigned"] as const).map((f) => (
                        <td key={f} className="px-2 py-1.5 text-right">
                          <NumberCell
                            label={`${city.name} ${cat.label} ${f === "assigned" ? "client waiting" : f}`}
                            value={c[f]}
                            onChange={(v) => setFleet(key, f, v)}
                          />
                        </td>
                      ))}
                      <td
                        className={cn(
                          "tabular px-4 py-1.5 text-right font-semibold",
                          idle < 0 ? "text-rose-700" : idle === 0 ? "text-muted" : undefined,
                        )}
                      >
                        {idle < 0 ? "Too many" : idle}
                      </td>
                    </tr>
                  );
                }),
              )}
            </tbody>
            <tfoot>
              <tr className="border-t-2 border-line font-bold">
                <th scope="row" className="px-4 py-3 text-left">All cities</th>
                <td />
                <td className="tabular px-2 py-3 text-right">{totals.owned}</td>
                <td className="tabular px-2 py-3 text-right">{totals.deployed}</td>
                <td className="tabular px-2 py-3 text-right">{totals.assigned}</td>
                <td className="tabular px-4 py-3 text-right">{totals.idle}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      </Card>

      <PlanTable
        title="Month-end targets"
        hint="Vehicles on the road by each month end, counted from zero. Leave a month blank for no target."
        months={months}
        field="target"
        cells={planCells}
        onChange={setPlan}
      />
      <PlanTable
        title="New vehicles arriving"
        hint="New vehicles that should have arrived by each month end, counted from zero."
        months={months}
        field="arriving"
        cells={planCells}
        onChange={setPlan}
      />

      {saveBar}
    </div>
  );
}

function PlanTable({
  title,
  hint,
  months,
  field,
  cells,
  onChange,
}: {
  title: string;
  hint: string;
  months: string[];
  field: keyof PlanCell;
  cells: Record<string, PlanCell>;
  onChange: (key: string, field: keyof PlanCell, v: string) => void;
}) {
  return (
    <Card className="overflow-hidden">
      <div className="px-4 pt-4 pb-2">
        <h2 className="text-[15px] font-semibold">{title}</h2>
        <p className="text-[13px] text-muted">{hint}</p>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[640px] border-collapse text-[14px]">
          <thead>
            <tr className="border-b border-line text-[12px] text-muted">
              <th scope="col" className="px-4 py-2.5 text-left font-semibold">Type</th>
              {months.map((m) => (
                <th key={m} scope="col" className="px-2 py-2.5 text-right font-semibold">{monthEndLabel(m)}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {CATS.map((cat) => (
              <tr key={cat.key}>
                <th scope="row" className="px-4 py-1.5 text-left font-semibold">{cat.label}</th>
                {months.map((m) => {
                  const key = `${m}|${cat.key}`;
                  return (
                    <td key={m} className="px-2 py-1.5 text-right">
                      <NumberCell
                        label={`${cat.label} ${title.toLowerCase()} ${monthEndLabel(m)}`}
                        value={cells[key]![field]}
                        onChange={(v) => onChange(key, field, v)}
                      />
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className="border-t-2 border-line font-bold">
              <th scope="row" className="px-4 py-3 text-left">Total</th>
              {months.map((m) => {
                const vals = CATS.map((c) => cells[`${m}|${c.key}`]![field]).filter((v) => v.trim() !== "");
                return (
                  <td key={m} className="tabular px-2 py-3 text-right">
                    {vals.length ? vals.reduce((s, v) => s + Number(v), 0) : "–"}
                  </td>
                );
              })}
            </tr>
          </tfoot>
        </table>
      </div>
    </Card>
  );
}

function NumberCell({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  return (
    <input
      type="number"
      inputMode="numeric"
      min={0}
      step={1}
      aria-label={label}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className="tabular h-10 w-[76px] rounded-lg border border-line bg-white px-2.5 text-right text-[14px] outline-none focus:border-brand focus:ring-2 focus:ring-brand/20"
    />
  );
}
