import { OPEN_STAGES } from "@/lib/constants";
import { todayInIndia } from "@/lib/utils";

/**
 * When an open deal "needs an update" (Vivek, Dec 2026).
 *
 * A deal is stale when nobody has added a note or moved its stage for
 * `staleAfterDays` days — the number is set in Admin → Reminders. Field edits
 * do not count: the point is that the conversation with the customer is
 * written down, and changing a price is not that. A brand-new deal counts from
 * the day it was raised.
 *
 * Only open stages, First Contact to Contracting. A won, lost or dormant deal
 * has nothing left to chase.
 *
 * Kept free of React and the database, so the rules and the wording of the
 * reminders are tested directly.
 */

export const STALE_DAYS_DEFAULT = 7;
export const STALE_DAYS_MIN = 1;
export const STALE_DAYS_MAX = 90;

/** Whole calendar days in India between two moments, never negative. */
export function daysSince(then: Date | string, now = new Date()) {
  const a = Date.parse(todayInIndia(new Date(then)));
  const b = Date.parse(todayInIndia(now));
  return Math.max(0, Math.round((b - a) / 86_400_000));
}

export function isStale(
  deal: { stage: string; lastActivityAt: Date | string },
  staleAfterDays: number,
  now = new Date(),
) {
  if (!(OPEN_STAGES as string[]).includes(deal.stage)) return false;
  return daysSince(deal.lastActivityAt, now) >= staleAfterDays;
}

export type StaleDeal = {
  id: string;
  accountName: string;
  name: string;
  city: string | null;
  stage: string;
  ownerId: string;
  ownerName: string;
  ownerEmail: string;
  /** Days since the last note or stage change. */
  days: number;
};

export type OwnerReminder = {
  ownerId: string;
  ownerName: string;
  ownerEmail: string;
  /** Longest-quiet first: that is the one to ring today. */
  deals: StaleDeal[];
};

/** One reminder per owner, never one per deal. Owners with the most first. */
export function groupByOwner(deals: StaleDeal[]): OwnerReminder[] {
  const map = new Map<string, OwnerReminder>();
  for (const d of deals) {
    let r = map.get(d.ownerId);
    if (!r) {
      map.set(
        d.ownerId,
        (r = {
          ownerId: d.ownerId,
          ownerName: d.ownerName,
          ownerEmail: d.ownerEmail,
          deals: [],
        }),
      );
    }
    r.deals.push(d);
  }
  for (const r of map.values()) {
    r.deals.sort((a, b) => b.days - a.days || a.accountName.localeCompare(b.accountName));
  }
  return [...map.values()].sort(
    (a, b) => b.deals.length - a.deals.length || a.ownerName.localeCompare(b.ownerName),
  );
}

const plural = (n: number, one: string, many = `${one}s`) =>
  `${n} ${n === 1 ? one : many}`;

/** The daily phone notification. */
export function pushMessage(r: OwnerReminder) {
  const shown = r.deals.slice(0, 3).map((d) => `${d.accountName} (${d.days}d)`);
  const more = r.deals.length - shown.length;
  return {
    title: `${plural(r.deals.length, "deal")} ${r.deals.length === 1 ? "needs" : "need"} an update`,
    body: shown.join(", ") + (more > 0 ? ` and ${more} more` : ""),
    url: "/pipeline?stale=1",
    // One a day, replacing yesterday's rather than stacking.
    tag: "stale-deals",
  };
}

const escapeHtml = (s: string) =>
  s.replace(/[&<>"']/g, (c) =>
    c === "&" ? "&amp;" : c === "<" ? "&lt;" : c === ">" ? "&gt;" : c === '"' ? "&quot;" : "&#39;",
  );

export type Email = { subject: string; html: string; text: string };

function shell(title: string, body: string, appUrl: string, path = "/pipeline?stale=1") {
  return `<!doctype html><html><body style="margin:0;background:#f6f7f9;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#101828">
<div style="max-width:560px;margin:0 auto;padding:24px 16px">
<h1 style="font-size:18px;margin:0 0 12px">${escapeHtml(title)}</h1>
${body}
<p style="margin:20px 0 0"><a href="${appUrl}${path}" style="display:inline-block;background:#101828;color:#fff;text-decoration:none;padding:10px 16px;border-radius:10px;font-weight:600;font-size:14px">Open the CRM</a></p>
<p style="font-size:12px;color:#667085;margin:20px 0 0">Sent by the Good Deal CRM every Monday. A deal counts as needing an update when nobody has added a note or changed its stage for a set number of days; an admin sets that number in Admin → Reminders.</p>
</div></body></html>`;
}

function dealTable(deals: StaleDeal[], appUrl: string) {
  const rows = deals
    .map(
      (d) => `<tr>
<td style="padding:8px 6px;border-top:1px solid #eaecf0"><a href="${appUrl}/opportunities/${d.id}" style="color:#101828;font-weight:600;text-decoration:none">${escapeHtml(d.accountName)}</a><div style="font-size:12px;color:#667085">${escapeHtml([d.city, d.stage].filter(Boolean).join(" · "))}</div></td>
<td style="padding:8px 6px;border-top:1px solid #eaecf0;text-align:right;white-space:nowrap;font-variant-numeric:tabular-nums">${plural(d.days, "day")}</td>
</tr>`,
    )
    .join("");
  return `<table style="width:100%;border-collapse:collapse;background:#fff;border:1px solid #eaecf0;border-radius:12px;font-size:14px">
<tr><th style="text-align:left;padding:8px 6px;font-size:12px;color:#667085">Deal</th><th style="text-align:right;padding:8px 6px;font-size:12px;color:#667085">No update for</th></tr>${rows}</table>`;
}

/** Monday's email to one deal owner: their own quiet deals. */
export function ownerEmail(
  r: OwnerReminder,
  staleAfterDays: number,
  appUrl: string,
  stageLabel: (stage: string) => string = (s) => s,
): Email {
  const deals = r.deals.map((d) => ({ ...d, stage: stageLabel(d.stage) }));
  const first = r.ownerName.split(" ")[0] ?? r.ownerName;
  const lead = `Hi ${first}, ${plural(deals.length, "of your deals has", "of your deals have")} had no note or stage change for ${plural(staleAfterDays, "day")} or more. Add a note with where each one stands, or move its stage.`;
  return {
    subject: `${plural(deals.length, "deal")} ${deals.length === 1 ? "needs" : "need"} an update`,
    html: shell(
      "Deals that need an update",
      `<p style="font-size:14px;line-height:1.5;margin:0 0 14px">${escapeHtml(lead)}</p>${dealTable(deals, appUrl)}`,
      appUrl,
    ),
    text:
      `${lead}\n\n` +
      deals.map((d) => `- ${d.accountName} (${d.stage}): ${plural(d.days, "day")}  ${appUrl}/opportunities/${d.id}`).join("\n") +
      `\n\n${appUrl}/pipeline?stale=1\n`,
  };
}

/** Monday's email to admins: who is behind, by how much. */
export function adminSummaryEmail(
  reminders: OwnerReminder[],
  staleAfterDays: number,
  appUrl: string,
): Email {
  const total = reminders.reduce((s, r) => s + r.deals.length, 0);
  const lead = total
    ? `${plural(total, "open deal")} across ${plural(reminders.length, "deal owner")} had no note or stage change for ${plural(staleAfterDays, "day")} or more.`
    : `Every open deal has been updated in the last ${plural(staleAfterDays, "day")}.`;
  const rows = reminders
    .map((r) => {
      const oldest = r.deals[0]!;
      return `<tr>
<td style="padding:8px 6px;border-top:1px solid #eaecf0;font-weight:600">${escapeHtml(r.ownerName)}</td>
<td style="padding:8px 6px;border-top:1px solid #eaecf0;text-align:right;font-variant-numeric:tabular-nums">${r.deals.length}</td>
<td style="padding:8px 6px;border-top:1px solid #eaecf0;color:#667085">${escapeHtml(oldest.accountName)} (${plural(oldest.days, "day")})</td>
</tr>`;
    })
    .join("");
  const table = reminders.length
    ? `<table style="width:100%;border-collapse:collapse;background:#fff;border:1px solid #eaecf0;border-radius:12px;font-size:14px">
<tr><th style="text-align:left;padding:8px 6px;font-size:12px;color:#667085">Deal owner</th><th style="text-align:right;padding:8px 6px;font-size:12px;color:#667085">Deals</th><th style="text-align:left;padding:8px 6px;font-size:12px;color:#667085">Quietest</th></tr>${rows}</table>`
    : "";
  return {
    subject: total
      ? `Weekly: ${plural(total, "deal")} ${total === 1 ? "needs" : "need"} an update`
      : "Weekly: every deal is up to date",
    html: shell(
      "Deals that need an update, by owner",
      `<p style="font-size:14px;line-height:1.5;margin:0 0 14px">${escapeHtml(lead)}</p>${table}`,
      appUrl,
      "/pipeline?stale=1&scope=all",
    ),
    text:
      `${lead}\n\n` +
      reminders
        .map((r) => `- ${r.ownerName}: ${r.deals.length} (quietest ${r.deals[0]!.accountName}, ${plural(r.deals[0]!.days, "day")})`)
        .join("\n") +
      `\n\n${appUrl}/pipeline?stale=1&scope=all\n`,
  };
}
