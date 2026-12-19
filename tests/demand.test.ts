import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { deployBoard, NO_CITY, type DemandDeal } from "../src/lib/demand";

const TODAY = "2026-12-19";

let n = 0;
const deal = (over: Partial<DemandDeal>): DemandDeal => ({
  stage: "closed_won",
  cityId: "blr",
  city: "Bangalore",
  category: "1t",
  accountId: `a${++n}`,
  client: `Client ${n}`,
  fleetSize: 10,
  vehiclesDeployed: 0,
  vehiclesDropped: 0,
  expectedCloseDate: null,
  deploymentDate: "2027-01-10",
  ...over,
});

describe("deployBoard", () => {
  it("counts won and contracting deals as ready, minus what is deployed or dropped", () => {
    const b = deployBoard(
      [
        deal({ fleetSize: 10, vehiclesDeployed: 3, vehiclesDropped: 2 }),
        deal({ stage: "contracting", fleetSize: 4 }),
      ],
      TODAY,
    );
    assert.equal(b.ready.total, 9);
    assert.equal(b.next.total, 0);
  });

  it("counts negotiation as coming next, full fleet, and leaves earlier stages out", () => {
    const b = deployBoard(
      [
        deal({ stage: "negotiation", fleetSize: 6 }),
        deal({ stage: "proposal", fleetSize: 50 }),
        deal({ stage: "first_contact", fleetSize: 50 }),
        deal({ stage: "closed_lost", fleetSize: 50 }),
      ],
      TODAY,
    );
    assert.equal(b.ready.total, 0);
    assert.equal(b.next.total, 6);
    assert.equal(b.cities.length, 1);
  });

  it("drops a won deal that is fully deployed", () => {
    const b = deployBoard([deal({ fleetSize: 5, vehiclesDeployed: 5 })], TODAY);
    assert.equal(b.cities.length, 0);
  });

  it("splits by vehicle category, with untyped deals in other", () => {
    const b = deployBoard(
      [
        deal({ category: "1t", fleetSize: 1 }),
        deal({ category: "1_7t", fleetSize: 2 }),
        deal({ category: "hcv", fleetSize: 3 }),
        deal({ category: null, fleetSize: 4 }),
      ],
      TODAY,
    );
    assert.deepEqual(b.ready, { "1t": 1, "1_7t": 2, hcv: 3, other: 4, total: 10 });
  });

  it("groups a client's deals in a city into one row, and the same client per city", () => {
    const b = deployBoard(
      [
        deal({ accountId: "hp", client: "Hyperpure", fleetSize: 20 }),
        deal({ accountId: "hp", client: "Hyperpure", stage: "negotiation", category: "1_7t", fleetSize: 5 }),
        deal({ accountId: "hp", client: "Hyperpure", cityId: "del", city: "Delhi NCR", fleetSize: 7 }),
      ],
      TODAY,
    );
    const blr = b.cities.find((c) => c.key === "blr")!;
    assert.equal(blr.clients.length, 1);
    assert.equal(blr.clients[0]!.ready["1t"], 20);
    assert.equal(blr.clients[0]!.next["1_7t"], 5);
    assert.equal(b.cities.find((c) => c.key === "del")!.ready.total, 7);
  });

  it("sorts cities by ready, then coming next, with no city last", () => {
    const b = deployBoard(
      [
        deal({ cityId: null, city: null, fleetSize: 99 }),
        deal({ cityId: "pun", city: "Pune", fleetSize: 2 }),
        deal({ cityId: "mum", city: "Mumbai", fleetSize: 2, stage: "contracting" }),
        deal({ cityId: "mum", city: "Mumbai", fleetSize: 9, stage: "negotiation" }),
        deal({ cityId: "del", city: "Delhi NCR", fleetSize: 30 }),
      ],
      TODAY,
    );
    assert.deepEqual(
      b.cities.map((c) => c.label),
      ["Delhi NCR", "Mumbai", "Pune", NO_CITY],
    );
  });

  it("marks the earliest due date and counts overdue vehicles", () => {
    const b = deployBoard(
      [
        deal({ accountId: "x", client: "X", deploymentDate: "2026-11-01", fleetSize: 4 }),
        deal({ accountId: "x", client: "X", deploymentDate: "2027-02-01", fleetSize: 6 }),
        // A contracting deal with no deployment date falls back to its closing date.
        deal({ stage: "contracting", deploymentDate: null, expectedCloseDate: "2026-12-01", fleetSize: 3 }),
        deal({ deploymentDate: null, fleetSize: 5 }),
      ],
      TODAY,
    );
    const rows = b.cities[0]!.clients;
    const x = rows.find((r) => r.key === "x")!;
    assert.equal(x.due, "2026-11-01");
    assert.equal(x.overdue, true);
    assert.equal(rows.find((r) => r.ready.total === 5)!.due, null);
    assert.equal(b.overdue, 7);
  });
});
