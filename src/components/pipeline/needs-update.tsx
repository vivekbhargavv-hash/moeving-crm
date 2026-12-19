import { Clock } from "lucide-react";

import { cn } from "@/lib/utils";

/**
 * An open deal nobody has written anything on for a while: no note and no
 * stage change for the number of days set in Admin → Reminders.
 *
 * Amber like "No agreement" — something to chase, not something broken.
 */
export function NeedsUpdateMark({
  days,
  className,
}: {
  days: number;
  className?: string;
}) {
  return (
    <span
      title={`No note or stage change for ${days} ${days === 1 ? "day" : "days"}. Add a note with where it stands.`}
      className={cn(
        "inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-800",
        className,
      )}
    >
      <Clock size={11} aria-hidden="true" />
      {days}d no update
    </span>
  );
}
