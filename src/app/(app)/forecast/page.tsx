import { ForecastGrid } from "@/components/forecast/grid";
import { ForecastTabs } from "@/components/forecast/tabs";
import { WinsGrid } from "@/components/forecast/wins";
import type { SalesStage } from "@/db/schema";
import { FORECAST_MONTHS } from "@/lib/forecast";
import { cn, pastMonths, todayInIndia, upcomingMonths } from "@/lib/utils";
import { requireSales } from "@/server/auth";
import {
  getForecast,
  getMasterData,
  getWins,
  type OpportunityFilters,
} from "@/server/queries";

export const dynamic = "force-dynamic";

export default async function ForecastPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const one = (k: string) => {
    const v = params[k];
    return typeof v === "string" && v ? v : undefined;
  };
  /** One `?stage=a,b` parameter to a list — the same shape the pipeline uses. */
  const list = (k: string) => (one(k) ?? "").split(",").filter(Boolean);

  // India's month, not the server's: from midnight to 05:30 on the 1st, UTC is
  // still in the month before.
  const months = upcomingMonths(FORECAST_MONTHS, new Date(todayInIndia()));
  const filters: OpportunityFilters = {
    // Every filter is multi-select, one `?key=a,b` parameter each — the
    // Pipeline's shape. A link saved when these took one value still works.
    cityIds: list("city"),
    vehicleTypeIds: list("vehicle"),
    vehicleCategories: list("cat"),
    ownerIds: list("spoc"),
    stages: list("stage") as SalesStage[],
    // No `from`: a deal whose closing month has passed is still open, and
    // belongs in the Overdue column rather than off the edge of the grid.
    to: lastDayOf(months[months.length - 1]!),
  };

  const tab = one("tab") === "wins" ? "wins" : "forecast";
  const winMonths = pastMonths(6);

  const [, forecast, wins, master] = await Promise.all([
    // Ops has no business on the forecast; it is revenue and margin.
    requireSales(),
    getForecast(months, filters),
    // Both are cheap grouped queries; fetching them together keeps switching
    // tabs instant instead of a round trip to Singapore each time.
    getWins(winMonths, { ownerIds: filters.ownerIds }),
    getMasterData(),
  ]);

  return (
    <>
      <h1
        className={cn(
          "hidden text-2xl font-semibold tracking-tight md:block",
          tab === "wins" ? "mb-3" : "mb-1",
        )}
      >
        {tab === "wins" ? "Wins" : "Sales Closure Forecast"}
      </h1>
      {/* What the grid is, in one line, on every width: the month is when the
          deal owner expects to CLOSE, not when trucks go out. */}
      {tab === "wins" ? null : (
        <p className="mb-3 text-[13px] text-muted md:text-sm">
          This is the expected sales closure month for all open deals.
        </p>
      )}

      <ForecastTabs active={tab} />

      {/* Desktop only. On a phone this pushed the grid itself below the fold,
          and the note under the grid already says what the numbers are. */}
      <p className="mb-3 hidden text-[13px] text-muted md:block md:text-sm">
        {tab === "wins"
          ? "Accounts closed won, by owner and month. Tap a number for the accounts."
          : "Expected vehicles by city and closing month. Tap a city for its clients, or a number to drill in."}
      </p>

      {tab === "wins" ? (
        <WinsGrid
          months={wins.months}
          rows={wins.rows}
          monthTotals={wins.monthTotals}
        />
      ) : (
        <ForecastGrid
          months={forecast.months}
          rows={forecast.rows}
          monthTotals={forecast.monthTotals}
          undated={forecast.undated}
          filters={filters}
          options={{
            cities: master.cities,
            vehicleTypes: master.vehicleTypes,
            users: master.users,
          }}
        />
      )}
    </>
  );
}

function lastDayOf(month: string) {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y!, m!, 0)).toISOString().slice(0, 10);
}
