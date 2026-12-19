import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  adminSummaryEmail,
  daysSince,
  groupByOwner,
  isStale,
  ownerEmail,
  pushMessage,
  type StaleDeal,
} from "../src/lib/stale-deals";

// 10:00 IST on Monday 21 Dec 2026.
const NOW = new Date("2026-12-21T04:30:00Z");

const deal = (over: Partial<StaleDeal>): StaleDeal => ({
  id: "d1",
  accountName: "Acme",
  name: "Acme",
  city: "Bangalore",
  stage: "proposal",
  ownerId: "u1",
  ownerName: "Divya Nair",
  ownerEmail: "divya@example.com",
  days: 10,
  ...over,
});

describe("daysSince", () => {
  it("counts India calendar days, not 24-hour periods", () => {
    // 23:00 IST on the 20th is yesterday in India, though only 11 hours ago.
    assert.equal(daysSince("2026-12-20T17:30:00Z", NOW), 1);
    // 00:30 IST on the 21st is today, though it is still the 20th in UTC.
    assert.equal(daysSince("2026-12-20T19:00:00Z", NOW), 0);
  });

  it("is never negative for a clock a little ahead", () => {
    assert.equal(daysSince("2026-12-22T04:30:00Z", NOW), 0);
  });
});

describe("isStale", () => {
  it("is stale exactly at the threshold", () => {
    assert.equal(isStale({ stage: "proposal", lastActivityAt: "2026-12-14T06:00:00Z" }, 7, NOW), true);
    assert.equal(isStale({ stage: "proposal", lastActivityAt: "2026-12-15T06:00:00Z" }, 7, NOW), false);
  });

  it("covers every open stage, Contracting included", () => {
    for (const stage of ["first_contact", "solutioning", "proposal", "negotiation", "contracting"]) {
      assert.equal(isStale({ stage, lastActivityAt: "2026-11-01T06:00:00Z" }, 7, NOW), true, stage);
    }
  });

  it("never flags a won, lost or dormant deal", () => {
    for (const stage of ["closed_won", "closed_lost", "dormant"]) {
      assert.equal(isStale({ stage, lastActivityAt: "2025-01-01T06:00:00Z" }, 7, NOW), false, stage);
    }
  });

  it("follows the admin's number", () => {
    const at = { stage: "negotiation", lastActivityAt: "2026-12-18T06:00:00Z" };
    assert.equal(isStale(at, 3, NOW), true);
    assert.equal(isStale(at, 4, NOW), false);
  });
});

describe("groupByOwner", () => {
  const deals = [
    deal({ id: "a", accountName: "Acme", days: 8 }),
    deal({ id: "b", accountName: "Bolt", days: 30 }),
    deal({ id: "c", accountName: "Zed", ownerId: "u2", ownerName: "Moin", days: 9 }),
  ];

  it("makes one reminder per owner, the busiest first", () => {
    const r = groupByOwner(deals);
    assert.deepEqual(r.map((x) => x.ownerId), ["u1", "u2"]);
  });

  it("puts the quietest deal first", () => {
    assert.deepEqual(groupByOwner(deals)[0]!.deals.map((d) => d.id), ["b", "a"]);
  });
});

describe("pushMessage", () => {
  it("names three deals and counts the rest", () => {
    const r = groupByOwner(
      ["A", "B", "C", "D", "E"].map((n, i) => deal({ id: n, accountName: n, days: 20 - i })),
    )[0]!;
    const m = pushMessage(r);
    assert.equal(m.title, "5 deals need an update");
    assert.equal(m.body, "A (20d), B (19d), C (18d) and 2 more");
    assert.equal(m.url, "/pipeline?stale=1");
  });

  it("says 'needs' for one", () => {
    assert.equal(pushMessage(groupByOwner([deal({})])[0]!).title, "1 deal needs an update");
  });
});

describe("emails", () => {
  it("greets the owner by first name and links every deal", () => {
    const e = ownerEmail(groupByOwner([deal({ id: "x1" })])[0]!, 7, "https://crm.test");
    assert.equal(e.subject, "1 deal needs an update");
    assert.match(e.text, /^Hi Divya, 1 of your deals has had no note/);
    assert.match(e.html, /https:\/\/crm\.test\/opportunities\/x1/);
  });

  it("escapes a customer name rather than rendering it as HTML", () => {
    const e = ownerEmail(groupByOwner([deal({ accountName: "<b>Evil</b> & Co" })])[0]!, 7, "https://crm.test");
    assert.doesNotMatch(e.html, /<b>Evil/);
    assert.match(e.html, /&lt;b&gt;Evil&lt;\/b&gt; &amp; Co/);
  });

  it("tells admins plainly when nobody is behind", () => {
    const e = adminSummaryEmail([], 7, "https://crm.test");
    assert.equal(e.subject, "Weekly: every deal is up to date");
  });

  it("summarises admins by owner", () => {
    const e = adminSummaryEmail(
      groupByOwner([deal({ days: 12 }), deal({ id: "z", ownerId: "u2", ownerName: "Moin" })]),
      7,
      "https://crm.test",
    );
    assert.equal(e.subject, "Weekly: 2 deals need an update");
    assert.match(e.text, /2 open deals across 2 deal owners/);
  });
});
