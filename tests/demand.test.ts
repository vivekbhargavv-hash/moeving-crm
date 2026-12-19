import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  deploymentSchedulePivot,
  deploymentStatusPivot,
  filterDeals,
  forecastPivot,
  headlines,
  OVERDUE,
  type DemandDeal,
} from "../src/lib/demand";

const MONTHS = ["2026-12", "2027-01", "2027-02", "2027-03", "2027-04", "2027-05"];

let n = 0;
const deal = (over: Partial<DemandDeal>): DemandDeal => ({
  stage: "proposal",
  cityId: "blr",
  city: "Bangalore",
  category: "1t",
  accountId: `a${++n}`,
  client: `Client ${n}`,
  fleetSize: 10,
  vehiclesDeployed: 0,
  vehiclesDropped: 0,
  price: 40_000,
  expectedCloseDate: "2027-01-15",
  deploymentDate: null,
  ...over,
});

describe("forecastPivot", () => {
  it("counts the full fleet, not a probability-weighted share", () => {
    const p = forecastPivot([deal({ stage: "first_contact", fleetSize: 12 })], "city", MONTHS);
    assert.equal(p.total.vehicles, 12);
    assert.equal(p.total.revenue, 12 * 40_000);
  });

  it("leaves won, lost and dormant deals out", () => {
    const p = forecastPivot(
      ["closed_won", "closed_lost", "dormant"].map((stage) => deal({ stage })),
      "city",
      MONTHS,
    );
    assert.equal(p.rows.length, 0);
  });

  it("puts a slipped closing month in Overdue, which appears only when used", () => {
    const without = forecastPivot([deal({})], "city", MONTHS);
    assert.equal(without.columns[0]!.key, "2026-12");
    const p = forecastPivot([deal({ expectedCloseDate: "2026-10-01" })], "city", MONTHS);
    assert.equal(p.columns[0]!.key, OVERDUE);
    assert.equal(p.totals[0]!.vehicles, 10);
  });

  it("says how much is undated or past the window instead of dropping it", () => {
    const p = forecastPivot(
      [deal({ expectedCloseDate: null, fleetSize: 3 }), deal({ expectedCloseDate: "2027-09-01", fleetSize: 4 })],
      "city",
      MONTHS,
    );
    assert.equal(p.total.vehicles, 0);
    assert.equal(p.undated, 3);
    assert.equal(p.later, 4);
  });

  it("groups clients by account, busiest first", () => {
    const p = forecastPivot(
      [
        deal({ accountId: "x", client: "Small", fleetSize: 2 }),
        deal({ accountId: "y", client: "Big", fleetSize: 20 }),
        deal({ accountId: "y", client: "Big", fleetSize: 5, expectedCloseDate: "2027-03-02" }),
      ],
      "client",
      MONTHS,
    );
    assert.deepEqual(p.rows.map((r) => [r.label, r.total.vehicles]), [["Big", 25], ["Small", 2]]);
  });

  it("lists categories 1T, 1.7T, HCV, then uncategorised", () => {
    const p = forecastPivot(
      [deal({ category: null }), deal({ category: "hcv" }), deal({ category: "1t", fleetSize: 1 }), deal({ category: "1_7t" })],
      "category",
      MONTHS,
    );
    assert.deepEqual(p.rows.map((r) => r.label), ["1T", "1.7T", "HCV", "No category"]);
  });
});

describe("deploymentStatusPivot", () => {
  const won = deal({ stage: "closed_won", fleetSize: 12, vehiclesDeployed: 7, vehiclesDropped: 2, price: 50_000 });

  it("splits what was sold into deployed, to deploy and dropped", () => {
    const p = deploymentStatusPivot([won], "city");
    const [sold, deployed, pending, dropped] = p.rows[0]!.cells;
    assert.equal(sold!.vehicles, 12);
    assert.equal(deployed!.vehicles, 7);
    assert.equal(pending!.vehicles, 3);
    assert.equal(dropped!.vehicles, 2);
  });

  it("money follows the vehicles in each column", () => {
    const p = deploymentStatusPivot([won], "city");
    assert.equal(p.rows[0]!.cells[1]!.revenue, 7 * 50_000);
  });

  it("totals a row by what was sold, not by adding overlapping columns", () => {
    assert.equal(deploymentStatusPivot([won], "city").total.vehicles, 12);
  });

  it("ignores open deals", () => {
    assert.equal(deploymentStatusPivot([deal({})], "city").rows.length, 0);
  });
});

describe("deploymentSchedulePivot", () => {
  it("lays out only what is still to go, by due month", () => {
    const p = deploymentSchedulePivot(
      [
        deal({ stage: "closed_won", fleetSize: 10, vehiclesDeployed: 4, deploymentDate: "2027-02-10" }),
        deal({ stage: "closed_won", fleetSize: 5, vehiclesDeployed: 5, deploymentDate: "2027-02-10" }),
      ],
      "city",
      MONTHS,
    );
    assert.equal(p.total.vehicles, 6);
    const feb = p.columns.findIndex((c) => c.key === "2027-02");
    assert.equal(p.totals[feb]!.vehicles, 6);
  });

  it("adds Overdue, Later and No date columns only when something is in them", () => {
    const base = deploymentSchedulePivot(
      [deal({ stage: "closed_won", deploymentDate: "2027-01-01" })],
      "city",
      MONTHS,
    );
    assert.deepEqual(base.columns.map((c) => c.key), MONTHS);
    const p = deploymentSchedulePivot(
      [
        deal({ stage: "closed_won", deploymentDate: "2026-11-01" }),
        deal({ stage: "closed_won", deploymentDate: "2027-08-01" }),
        deal({ stage: "closed_won", deploymentDate: null }),
      ],
      "city",
      MONTHS,
    );
    assert.deepEqual(p.columns.map((c) => c.key), [OVERDUE, ...MONTHS, "later", "nodate"]);
  });
});

describe("headlines and filters", () => {
  const deals = [
    deal({ stage: "closed_won", fleetSize: 10, vehiclesDeployed: 6, price: 30_000, cityId: "hyd", category: "hcv" }),
    deal({ fleetSize: 5, expectedCloseDate: "2027-02-01" }),
    deal({ fleetSize: 8, expectedCloseDate: "2027-11-01" }),
  ];

  it("counts deployed, still to deploy, the forecast window and the whole pipeline", () => {
    const h = headlines(deals, MONTHS);
    assert.deepEqual(h.deployed, { vehicles: 6, revenue: 180_000 });
    assert.equal(h.toDeploy.vehicles, 4);
    assert.equal(h.forecast.vehicles, 5);
    assert.equal(h.pipeline.vehicles, 13);
  });

  it("narrows by city and category", () => {
    assert.equal(filterDeals(deals, { cityId: "hyd" }).length, 1);
    assert.equal(filterDeals(deals, { category: "1t" }).length, 2);
    assert.equal(filterDeals(deals, { cityId: "hyd", category: "1t" }).length, 0);
  });
});
