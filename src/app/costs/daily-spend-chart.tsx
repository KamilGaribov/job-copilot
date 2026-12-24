import type { DailySpend } from "@/db/queries/costs";
import { formatCalendarDate } from "../jobs/format";

/** A clean top for the y-axis: 1, 2 or 5 times a power of ten, at or above the largest value. */
export function niceCeiling(value: number): number {
  if (!(value > 0)) return 0.01;
  const power = 10 ** Math.floor(Math.log10(value));
  const step = [1, 2, 5, 10].find((factor) => value <= factor * power) ?? 10;
  return step * power;
}

const money = (value: number) => (value === 0 ? "$0" : value < 0.01 ? `$${value.toFixed(4)}` : `$${value.toFixed(2)}`);

/**
 * Spend per day as columns: one series, so one color and no legend. Each column is a
 * focusable hover target the full height of the plot, with a tooltip; the table view
 * below carries the same numbers for screen readers and for copying.
 */
export function DailySpendChart({ days }: { days: DailySpend[] }) {
  const max = Math.max(0, ...days.map((day) => day.usd));
  const top = niceCeiling(max);
  const peak = days.findIndex((day) => day.usd === max && max > 0);
  const labelAt = new Set([0, Math.floor((days.length - 1) / 2), days.length - 1]);

  return (
    <figure className="flex flex-col gap-2">
      <div className="grid grid-cols-[auto_1fr] gap-x-2">
        <div className="flex h-40 flex-col justify-between text-right text-xs tabular-nums text-muted-foreground">
          <span className="-translate-y-1/2">{money(top)}</span>
          <span className="translate-y-1/2">$0</span>
        </div>
        <div className="relative flex h-40 items-end gap-0.5 border-b border-border">
          <div aria-hidden className="absolute inset-x-0 top-0 border-t border-border/60" />
          <div aria-hidden className="absolute inset-x-0 top-1/2 border-t border-border/60" />
          {days.map((day, index) => {
            const align = index < 4 ? "left-0" : index > days.length - 5 ? "right-0" : "left-1/2 -translate-x-1/2";
            const label = `${formatCalendarDate(day.day)}: ${money(day.usd)}, ${day.calls} call${day.calls === 1 ? "" : "s"}`;
            return (
              <div key={day.day} tabIndex={0} aria-label={label} className="group relative flex h-full flex-1 items-end justify-center outline-none">
                {index === peak && (
                  <span
                    className="absolute bg-card px-0.5 text-xs tabular-nums text-muted-foreground"
                    style={{ bottom: `calc(${(day.usd / top) * 100}% + 4px)` }}
                  >
                    {money(day.usd)}
                  </span>
                )}
                <div
                  className="w-full max-w-6 rounded-t-[4px] bg-primary transition-opacity group-hover:opacity-80 group-focus-visible:opacity-80"
                  style={{ height: `${(day.usd / top) * 100}%`, minHeight: day.usd > 0 ? 2 : 0 }}
                />
                <div
                  role="tooltip"
                  className={`pointer-events-none absolute bottom-full z-10 mb-2 hidden whitespace-nowrap rounded-md border bg-popover px-2 py-1 text-xs text-popover-foreground shadow-sm group-hover:block group-focus-visible:block ${align}`}
                >
                  {label}
                </div>
              </div>
            );
          })}
        </div>
        <div />
        <div className="relative h-4 text-xs text-muted-foreground">
          {days.map((day, index) =>
            labelAt.has(index) ? (
              <span
                key={day.day}
                className={`absolute ${index === 0 ? "left-0" : index === days.length - 1 ? "right-0" : "-translate-x-1/2"}`}
                style={index !== 0 && index !== days.length - 1 ? { left: `${((index + 0.5) / days.length) * 100}%` } : undefined}
              >
                {formatCalendarDate(day.day)}
              </span>
            ) : null,
          )}
        </div>
      </div>
      <details className="text-sm">
        <summary className="cursor-pointer text-muted-foreground">Show as a table</summary>
        <table className="mt-2 w-full text-sm">
          <thead>
            <tr className="text-left text-muted-foreground">
              <th className="font-normal">Day (Baku)</th>
              <th className="text-right font-normal">Spend</th>
              <th className="text-right font-normal">Calls</th>
            </tr>
          </thead>
          <tbody>
            {days
              .filter((day) => day.calls > 0)
              .map((day) => (
                <tr key={day.day}>
                  <td>{formatCalendarDate(day.day)}</td>
                  <td className="text-right tabular-nums">${day.usd.toFixed(4)}</td>
                  <td className="text-right tabular-nums">{day.calls}</td>
                </tr>
              ))}
          </tbody>
        </table>
      </details>
    </figure>
  );
}
