import { ChevronRight } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { after } from "next/server";

import { deployBoard, type ClientRow, type Counts } from "@/lib/demand";
import { cn, formatDateTimeInIndia, num, todayInIndia } from "@/lib/utils";
import {
  getDemandDeals,
  recordLeadershipView,
  resolveLeadershipLink,
} from "@/server/demand-queries";

import { PlanSection } from "./plan-section";

export const dynamic = "force-dynamic";

/**
 * The leadership page (Vivek, Dec 2026). Opens on Plan vs actual — progress
 * toward the fleet target, per vehicle category — with a switch to Live
 * demand: the vehicles ops has to put on the road, by city, opening into
 * clients, in 1T / 1.7T / HCV. Big number: ready now (won or contracting, not
 * yet deployed). Small grey "+n": coming next (in negotiation).
 *
 * The link in the address IS the access — made, counted and switched off in
 * Admin → Leadership links. It is read-only and rendered on the server; a
 * city opens with a plain <details>, so no app code runs in the browser. Kept
 * out of search engines, and sends no referrer, so the token does not leak to
 * a site someone clicks through to.
 */
export const metadata: Metadata = {
  title: "Plan vs actual · Good Deal",
  robots: { index: false, follow: false, nocache: true },
  referrer: "no-referrer",
};

type Col = { key: keyof Omit<Counts, "total">; label: string };
const BASE_COLS: Col[] = [
  { key: "1t", label: "1T" },
  { key: "1_7t", label: "1.7T" },
  { key: "hcv", label: "HCV" },
];

type View = "plan" | "demand";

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

  const view: View = sp.view === "demand" ? "demand" : "plan";
  const today = todayInIndia();
  const board = deployBoard(await getDemandDeals(link.organizationId), today);
  const base = `/view/${token}`;

  return (
    <div className="min-h-dvh bg-canvas">
      <div className="mx-auto max-w-6xl px-4 py-6 md:px-6 md:py-10">
        <header className="mb-5 flex flex-wrap items-end justify-between gap-3 md:mb-6">
          <div>
            <p className="text-[12px] font-semibold uppercase tracking-wide text-brand-ink">
              {link.organizationName} · {view === "plan" ? "Plan vs actual" : "Live demand"}
            </p>
            {view === "plan" ? (
              <h1 className="mt-1 text-[26px] font-bold tracking-tight md:text-[32px]">Plan vs actual</h1>
            ) : (
              <h1 className="mt-1 text-[26px] font-bold tracking-tight md:text-[32px]">Vehicles to deploy</h1>
            )}
            <p className="mt-1 max-w-2xl text-[13.5px] text-muted md:text-[15px]">
              {view === "plan"
                ? "Actual = vehicles deployed + vehicles with signed demand. Ticks mark the month-end targets."
                : "Big number: ready for ops now (signed or contracting, not yet on the road). Small number: coming next (in negotiation). Tap a city to see its clients."}
            </p>
          </div>
          <div className="flex flex-col items-end gap-2">
            <nav aria-label="View" className="flex h-11 rounded-xl border border-line bg-white p-[3px]">
              {(
                [
                  ["plan", "Plan vs actual", base],
                  ["demand", "Live demand", `${base}?view=demand`],
                ] as const
              ).map(([key, label, href]) => (
                <Link
                  key={key}
                  href={href}
                  aria-current={view === key ? "page" : undefined}
                  className={cn(
                    "flex items-center rounded-lg px-3.5 text-[13.5px] font-semibold transition",
                    view === key ? "bg-ink text-white" : "text-muted hover:bg-canvas hover:text-ink",
                  )}
                >
                  {label}
                </Link>
              ))}
            </nav>
            <p className="flex items-center gap-2 text-[12.5px] text-muted">
              <span className="size-2 rounded-full bg-brand" aria-hidden="true" />
              Live · {formatDateTimeInIndia(new Date())}
            </p>
          </div>
        </header>

        {view === "plan" ? (
          <PlanSection organizationId={link.organizationId} board={board} today={today} demandHref={`${base}?view=demand`} />
        ) : (
          <LiveDemand board={board} today={today} />
        )}

        <footer className="mt-8 border-t border-line pt-4 text-[12px] leading-relaxed text-muted">
          {view === "plan"
            ? "Deployed and fleet counts are entered by MoEVing each week; signed demand is live from the CRM. Signed = won and contracting deals, less vehicles already deployed or dropped. Negotiation is shown but not counted. "
            : "Ready = vehicles in won and contracting deals, less those already deployed or dropped. Coming next = the full fleet of deals in negotiation. Earlier stages are not counted. A due date is the deal\u2019s deployment date (or, before it is set, its closing date). "}
          Vehicle categories: 1T (Tata Ace), 1.7T (Switch, Eicher, Montra), HCV (Ultra series). This link was
          shared with you by MoEVing — please do not forward it.
        </footer>
      </div>
    </div>
  );
}

function LiveDemand({ board, today }: { board: ReturnType<typeof deployBoard>; today: string }) {
  // Deals with no vehicle type get a column only while there are some, so the
  // gap is visible without crowding the board when there are none.
  const cols: Col[] =
    board.ready.other || board.next.other ? [...BASE_COLS, { key: "other", label: "Not set" }] : BASE_COLS;
  return (
    <>
      <section aria-label="Totals" className="mb-5 flex flex-wrap gap-3 md:mb-6">
          <div className="flex flex-[1_1_300px] items-center gap-6 rounded-[16px] bg-ink px-5 py-4 text-white md:px-6 md:py-5">
            <div>
              <p className="text-[13px] text-white/70">Ready to deploy</p>
              <p className="tabular text-[40px] font-bold leading-none tracking-tight md:text-[44px]">
                {num(board.ready.total)}
              </p>
            </div>
            <div className="w-px self-stretch bg-white/15" aria-hidden="true" />
            <div>
              <p className="text-[13px] text-white/70">Coming next</p>
              <p className="tabular text-[40px] font-bold leading-none tracking-tight text-white/60 md:text-[44px]">
                +{num(board.next.total)}
              </p>
            </div>
            {board.overdue ? (
              <p className="ml-auto self-start text-right text-[12.5px] text-amber-300">
                {num(board.overdue)} past
                <br />
                due date
              </p>
            ) : null}
          </div>
          <div
            className="grid flex-[2_1_440px] gap-3 rounded-[16px] border border-line bg-white px-5 py-4 md:px-6 md:py-5"
            style={{ gridTemplateColumns: `repeat(${cols.length}, minmax(0, 1fr))` }}
          >
            {cols.map((c) => (
              <div key={c.key}>
                <p className="text-[13px] text-muted">{c.label}</p>
                <p className="tabular text-[24px] font-bold md:text-[28px]">
                  <span className={board.ready[c.key] ? undefined : "text-muted"}>{num(board.ready[c.key])}</span>{" "}
                  {board.next[c.key] ? (
                    <span className="text-[14px] font-medium text-muted">+{num(board.next[c.key])}</span>
                  ) : null}
                </p>
              </div>
            ))}
          </div>
        </section>

        {board.cities.length === 0 ? (
          <p className="rounded-[16px] border border-line bg-white px-4 py-10 text-center text-sm text-muted">
            Nothing is waiting to be deployed.
          </p>
        ) : (
          <>
            <DesktopBoard board={board} cols={cols} today={today} />
            <PhoneBoard board={board} cols={cols} today={today} />
          </>
        )}

    </>
  );
}

type BoardProps = { board: ReturnType<typeof deployBoard>; cols: Col[]; today: string };

/* ------------------------------------------------------------------ desktop */

function DesktopBoard({ board, cols }: BoardProps) {
  const grid = { gridTemplateColumns: `minmax(0, 1fr) repeat(${cols.length + 1}, 112px)` };
  return (
    <section aria-label="By city" className="hidden overflow-hidden rounded-[16px] border border-line bg-white md:block">
      <div style={grid} className="grid border-b border-line bg-canvas/60 px-5 py-3 text-[12px] font-semibold uppercase tracking-wide text-muted">
        <span>City</span>
        {cols.map((c) => (
          <span key={c.key} className="text-right">{c.label}</span>
        ))}
        <span className="text-right">Total</span>
      </div>
      {board.cities.map((city, i) => (
        <details key={city.key} open={i === 0} className="group border-b border-line">
          <summary
            style={grid}
            className="grid min-h-[52px] cursor-pointer list-none items-center px-5 hover:bg-canvas/50 [&::-webkit-details-marker]:hidden"
          >
            <span className="flex items-center gap-2.5 font-semibold">
              <ChevronRight className="size-4 text-muted transition group-open:rotate-90" aria-hidden="true" />
              {city.label}
              <span className="text-[13px] font-normal text-muted">
                {city.clients.length} {city.clients.length === 1 ? "client" : "clients"}
              </span>
            </span>
            {cols.map((c) => (
              <Pair key={c.key} ready={city.ready[c.key]} next={city.next[c.key]} bold />
            ))}
            <Pair ready={city.ready.total} next={city.next.total} bold />
          </summary>
          <div className="bg-canvas/60">
            {city.clients.map((client) => (
              <div key={client.key} style={grid} className="grid min-h-[46px] items-center border-t border-line/70 px-5">
                <span className="flex min-w-0 items-center gap-2.5 pl-[26px]">
                  <span className="truncate">{client.label}</span>
                  <DueTag client={client} />
                </span>
                {cols.map((c) => (
                  <Pair key={c.key} ready={client.ready[c.key]} next={client.next[c.key]} />
                ))}
                <Pair ready={client.ready.total} next={client.next.total} bold />
              </div>
            ))}
          </div>
        </details>
      ))}
      <div style={grid} className="grid min-h-[56px] items-center border-t-2 border-line px-5 font-bold">
        <span>All cities</span>
        {cols.map((c) => (
          <Pair key={c.key} ready={board.ready[c.key]} next={board.next[c.key]} bold />
        ))}
        <Pair ready={board.ready.total} next={board.next.total} bold />
      </div>
    </section>
  );
}

/** "42 +12": what is ready, then what is coming next, quieter. */
function Pair({ ready, next, bold }: { ready: number; next: number; bold?: boolean }) {
  return (
    <span className="tabular text-right">
      {ready || !next ? (
        <span className={cn(bold ? "font-semibold" : "font-medium", !ready && "font-normal text-line")}>
          {ready ? num(ready) : "–"}
        </span>
      ) : null}
      {next ? <span className="ml-1 text-[12.5px] text-muted">+{num(next)}</span> : null}
    </span>
  );
}

/* -------------------------------------------------------------------- phone */

function PhoneBoard({ board, cols }: BoardProps) {
  const grid = { gridTemplateColumns: `minmax(0, 1fr) repeat(${cols.length}, 48px)` };
  return (
    <section aria-label="By city" className="flex flex-col gap-3 md:hidden">
      {board.cities.map((city, i) => (
        <details key={city.key} open={i === 0} className="group rounded-[14px] border border-line bg-white">
          <summary className="flex cursor-pointer list-none flex-col gap-2.5 p-4 [&::-webkit-details-marker]:hidden">
            <span className="flex items-center justify-between gap-3">
              <span className="flex items-center gap-2 text-[17px] font-semibold">
                <ChevronRight className="size-4 text-muted transition group-open:rotate-90" aria-hidden="true" />
                {city.label}
              </span>
              <span className="tabular text-[22px] font-bold">
                {city.ready.total || !city.next.total ? num(city.ready.total) : null}
                {city.next.total ? (
                  <span className="ml-1 text-[13px] font-medium text-muted">+{num(city.next.total)}</span>
                ) : null}
              </span>
            </span>
            <span className="flex flex-wrap gap-1.5 pl-6 text-[13px] text-muted">
              {cols.map((c) => (
                <span key={c.key} className="rounded-full bg-canvas px-2.5 py-0.5">
                  {c.label}{" "}
                  {city.ready[c.key] || !city.next[c.key] ? (
                    <strong className={city.ready[c.key] ? "text-ink" : "font-normal text-muted"}>
                      {city.ready[c.key] ? num(city.ready[c.key]) : "–"}
                    </strong>
                  ) : null}
                  {city.next[c.key] ? <span> +{num(city.next[c.key])}</span> : null}
                </span>
              ))}
            </span>
          </summary>
          <div className="border-t border-line px-4 pb-2.5">
            <div style={grid} className="grid gap-2 pb-1 pt-2.5 text-[11px] font-semibold uppercase tracking-wide text-muted">
              <span>Client</span>
              {cols.map((c) => (
                <span key={c.key} className="text-right">{c.label}</span>
              ))}
            </div>
            {city.clients.map((client) => (
              <div key={client.key} style={grid} className="grid items-center gap-2 border-t border-line/70 py-2 text-[14px]">
                <span className="flex min-w-0 flex-col items-start gap-0.5">
                  <span className="w-full truncate">{client.label}</span>
                  <DueTag client={client} />
                </span>
                {cols.map((c) => (
                  <span key={c.key} className="tabular text-right leading-tight">
                    {client.ready[c.key] || !client.next[c.key] ? (
                      <span className={client.ready[c.key] ? undefined : "text-line"}>
                        {client.ready[c.key] ? num(client.ready[c.key]) : "–"}
                      </span>
                    ) : null}
                    {client.next[c.key] ? (
                      <span className="block text-[11.5px] text-muted">+{num(client.next[c.key])}</span>
                    ) : null}
                  </span>
                ))}
              </div>
            ))}
          </div>
        </details>
      ))}
    </section>
  );
}

/* -------------------------------------------------------------------- bits */

function DueTag({ client }: { client: ClientRow }) {
  const [label, tone] = !client.ready.total
    ? ["Negotiating", "bg-canvas text-muted ring-1 ring-line"]
    : !client.due
      ? ["No date", "bg-canvas text-muted ring-1 ring-line"]
      : client.overdue
        ? [`Due ${dayMonth(client.due)}`, "bg-amber-50 text-amber-800"]
        : [`Due ${dayMonth(client.due)}`, "bg-brand-soft text-brand-ink"];
  return (
    <span className={cn("shrink-0 whitespace-nowrap rounded-full px-2 py-0.5 text-[11.5px] font-medium", tone)}>
      {label}
    </span>
  );
}

/** "2026-11-03" → "3 Nov". The year only matters once it is not this one. */
function dayMonth(iso: string) {
  const d = new Date(`${iso}T00:00:00Z`);
  const s = d.toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "UTC" });
  return iso.slice(0, 4) === todayInIndia().slice(0, 4) ? s : `${s} ${iso.slice(2, 4)}`;
}

function Inactive() {
  return (
    <div className="flex min-h-dvh flex-col items-center justify-center gap-3 bg-canvas px-6 text-center">
      <h1 className="text-xl font-semibold tracking-tight">This link is not active</h1>
      <p className="max-w-sm text-sm text-muted">
        It may have been switched off, or copied incompletely. Ask whoever shared it with you for a new
        one.
      </p>
    </div>
  );
}
