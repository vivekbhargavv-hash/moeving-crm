import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  monthEnd,
  monthEndLabel,
  planningMonths,
  planVsActual,
  type InventoryRow,
  type PlanRow,
} from "../src/lib/fleet-plan";

const TODAY = "2026-12-19";

// Vivek's plan: 313 owned today (193 × 1T, 120 × 1.7T), 653 on the road by
// the end of February.
const inventory: InventoryRow[] = [
  { category: "1t", owned: 193, deployed: 130, assigned: 40 },
  { category: "1_7t", owned: 120, deployed: 70, assigned: 25 },
];
const plan: PlanRow[] = [
  { month: "2026-12-01", category: "1t", target: 150, arriving: 0 },
  { month: "2027-01-01", category: "1t", target: 255, arriving: 80 },
  { month: "2027-02-01", category: "1t", target: 363, arriving: 170 },
  { month: "2026-12-01", category: "1_7t", target: 85, arriving: 0 },
  { month: "2027-01-01", category: "1_7t", target: 170, arriving: 60 },
  { month: "2027-02-01", category: "1_7t", target: 256, arriving: 136 },
  { month: "2026-12-01", category: "hcv", target: null, arriving: null },
  { month: "2027-01-01", category: "hcv", target: 15, arriving: 15 },
  { month: "2027-02-01", category: "hcv", target: 34, arriving: 34 },
];
const ready = { "1t": 128, "1_7t": 22, hcv: 0 };
const next = { "1t": 78, "1_7t": 32, hcv: 1 };

const view = () => planVsActual({ inventory, plan, ready, next, today: TODAY });
const bar = (key: string) => view().bars.find((b) => b.key === key)!;

describe("planVsActual", () => {
  it("counts actual as deployed plus signed demand, and the goal as the last month's target", () => {
    const all = bar("all");
    assert.equal(all.target, 653);
    assert.equal(all.deployed, 200);
    assert.equal(all.ready, 150);
    assert.equal(all.actual, 350);
    assert.equal(all.next, 111);
    assert.equal(view().goalMonth, "2027-02-01");
  });

  it("puts a tick at each month-end target", () => {
    assert.deepEqual(
      bar("all").ticks.map((t) => [t.label, t.target]),
      [["Dec", 235], ["Jan", 440], ["Feb", 653]],
    );
  });

  it("reads ahead, on pace and behind from the first target not yet met", () => {
    assert.equal(bar("1t").status!.kind, "ahead");
    assert.equal(bar("1_7t").status!.label, "On pace for Dec");
    assert.equal(bar("1_7t").gapNote, "78 short of the Jan target (170)");
    // HCV has no December target, so January is its first.
    assert.equal(bar("hcv").status!.label, "Behind for Jan");
  });

  it("says covered when actual meets every target", () => {
    const v = planVsActual({ inventory, plan, ready: { "1t": 400, "1_7t": 300, hcv: 40 }, next, today: TODAY });
    assert.equal(v.bars[0]!.status!.kind, "covered");
  });

  it("works out demand still to find, before and after negotiation", () => {
    assert.deepEqual(
      view().sales.map((s) => [s.label, s.toFind, s.afterNext]),
      [["1T", 105, 27], ["1.7T", 164, 132], ["HCV", 34, 33]],
    );
  });

  it("finds signed demand with no vehicle, and idle vehicles with no demand", () => {
    const [t1, t17, hcv] = view().supply;
    // 1T: 128 signed − 40 assigned = 88 waiting; 23 idle take some; 65 have no vehicle.
    assert.deepEqual([t1!.idle, t1!.noVehicle, t1!.idleUnused, t1!.arriving], [23, 65, 0, 170]);
    // 1.7T: all 22 signed are covered by the 25 assigned; 25 idle need demand.
    assert.deepEqual([t17!.idle, t17!.noVehicle, t17!.idleUnused], [25, 0, 25]);
    assert.equal(hcv!.arriving, 34);
  });

  it("lists month ends with their gap and days left", () => {
    assert.deepEqual(
      view().months.map((m) => [m.label, m.target, m.gap, m.daysLeft]),
      [["31 Dec", 235, -115, 12], ["31 Jan", 440, 90, 43], ["28 Feb", 653, 303, 71]],
    );
  });

  it("ignores months already gone, and says when there is no plan or fleet", () => {
    const v = planVsActual({ inventory: [], plan, ready, next, today: "2027-03-02" });
    assert.equal(v.hasPlan, false);
    assert.equal(v.hasFleet, false);
    assert.equal(v.bars[0]!.status, null);
  });
});

describe("month helpers", () => {
  it("finds month ends, labels and the planning window", () => {
    assert.equal(monthEnd("2027-02-01"), "2027-02-28");
    assert.equal(monthEndLabel("2026-12-01"), "31 Dec");
    assert.deepEqual(planningMonths("2026-12-19", 3), ["2026-12-01", "2027-01-01", "2027-02-01"]);
  });
});
