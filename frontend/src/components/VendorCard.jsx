import { AlertTriangle } from "lucide-react";
import { CAUSE_LABEL, count, shortDay } from "../services/words";

const STATUS = {
  good:    { label: "Good",    text: "text-emerald-400", bar: "bg-emerald-500", border: "border-gray-800" },
  watch:   { label: "Watch",   text: "text-amber-400",   bar: "bg-amber-500",   border: "border-gray-800" },
  poor:    { label: "Poor",    text: "text-rose-400",    bar: "bg-rose-500",    border: "border-rose-500/40" },
  unknown: { label: "Too few legs to judge", text: "text-gray-400", bar: "bg-gray-600", border: "border-gray-800" },
};

const TREND = { improving: ["Improving", "text-emerald-400"], declining: ["Declining", "text-rose-400"], no_clear_change: ["No clear change", "text-gray-400"] };

function trendInWords({ points }) {
  if (points === 0) return "the same on-time rate in both halves of this period";
  return `on-time rate ${count(Math.abs(points), "point")} ${points > 0 ? "higher" : "lower"} in the second half of this period`;
}

// A number that shows the records behind it when it is clicked
function Figure({ value, label, note, onOpen }) {
  const text = (
    <>
      <span className="block text-lg font-bold text-white tabular-nums">{value ?? "–"}</span>
      <span className="block text-xs text-gray-400">{label}</span>
      {note && <span className="block text-xs text-gray-500">{note}</span>}
    </>
  );
  const box = "bg-gray-950/50 border border-gray-800 rounded-xl p-3 text-left";
  return onOpen ? <button onClick={onOpen} className={`${box} hover:border-gray-600 transition-colors`}>{text}</button> : <div className={box}>{text}</div>;
}

// `onOpen(title, filter)` shows the records that match the filter
export default function VendorCard({ vendor: v, onOpen }) {
  const status = STATUS[v.status];
  const causes = Object.entries(v.causes).sort(([a, n], [b, m]) => (a === "unknown") - (b === "unknown") || m - n);
  const open = (title, filter) => () => onOpen(`${v.name}: ${title}`, filter);
  const ifAny = (n, handler) => (n > 0 ? handler : undefined);

  return (
    <article aria-label={v.name} className={`bg-gray-900/60 rounded-2xl p-5 border ${status.border} flex flex-col gap-5`}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="text-lg font-bold text-white">{v.name}</h3>
          <p className="text-xs text-gray-400">{v.type}</p>
        </div>
        <div className="text-right shrink-0">
          <div className={`text-3xl font-black tabular-nums ${status.text}`}>{v.on_time_rate === null ? "–" : `${v.on_time_rate}%`}</div>
          <div className="text-xs text-gray-400">on time</div>
          <div className={`text-xs font-semibold ${status.text}`}>{status.label}</div>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3">
        <Figure value={v.legs} label={v.legs === 1 ? "leg" : "legs"} onOpen={ifAny(v.legs, open("all legs", {}))} />
        <Figure value={v.late} label="late" note={v.late_now > 0 && `${v.late_now} of them still on the way`} onOpen={ifAny(v.late, open("late legs", { outcome: "late" }))} />
        <Figure value={v.avg_delay_hours === null ? null : `${v.avg_delay_hours} h`} label="average delay" note="of the late legs" onOpen={ifAny(v.late, open("late legs", { outcome: "late" }))} />
        <Figure
          value={v.own_fault_rate === null ? null : `${v.own_fault_rate}%`}
          label="its own fault"
          note={`${v.own_fault} of ${count(v.cause_known, "known cause")}`}
          onOpen={ifAny(v.cause_known, open("late legs with a known cause", { cause: "known" }))}
        />
      </div>

      <div>
        <p className="text-sm">
          {v.trend ? (
            <><strong className={TREND[v.trend.direction][1]}>{TREND[v.trend.direction][0]}</strong><span className="text-gray-500">: {trendInWords(v.trend)}</span></>
          ) : (
            <span className="text-gray-500">Too few legs to see a trend</span>
          )}
        </p>
        <div className="grid grid-cols-6 gap-1.5 mt-3" role="group" aria-label="On-time rate over the period">
          {v.blocks.map((b) => {
            const days = b.to ? `${shortDay(b.from)} to ${shortDay(b.to)}` : `since ${shortDay(b.from)}`;
            return (
              <button
                key={b.from}
                disabled={!b.legs}
                onClick={open(`legs ${days}`, { from: b.from, ...(b.to && { to: b.to }) })}
                aria-label={b.legs ? `${days}: ${b.on_time_rate}% of ${count(b.legs, "leg")} on time` : `${days}: no legs`}
                className="group text-center text-xs"
              >
                <span className="block text-gray-300 tabular-nums">{b.legs ? `${b.on_time_rate}%` : "–"}</span>
                <span className="flex items-end h-14 rounded bg-gray-800/60 overflow-hidden mt-1">
                  <span className={`block w-full ${status.bar} opacity-70 group-hover:opacity-100 transition-opacity`} style={{ height: `${b.on_time_rate ?? 0}%` }} />
                </span>
                <span className="block text-[10px] text-gray-500 mt-1 whitespace-nowrap">{shortDay(b.from)}</span>
              </button>
            );
          })}
        </div>
      </div>

      {causes.length > 0 && (
        <div>
          <h4 className="text-xs text-gray-400 mb-2">Why its legs were late</h4>
          <ul className="space-y-1">
            {causes.map(([cause, n]) => (
              <li key={cause}>
                <button onClick={open(`late, ${CAUSE_LABEL[cause].toLowerCase()}`, { cause })} className="w-full grid grid-cols-[10rem_1fr_1.5rem] items-center gap-2 text-left text-xs text-gray-300 hover:text-white">
                  <span>{CAUSE_LABEL[cause]}</span>
                  <span className="h-1.5 rounded bg-gray-800 overflow-hidden" aria-hidden="true">
                    <span className={`block h-full ${cause === "unknown" ? "bg-gray-600" : "bg-sky-500"}`} style={{ width: `${(100 * n) / v.late}%` }} />
                  </span>
                  <span className="text-right tabular-nums">{n}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      {v.weakest_route && (
        <button
          onClick={open("its weakest route", { origin: v.weakest_route.origin, destination: v.weakest_route.destination })}
          className="mt-auto text-left p-3 bg-amber-500/5 border border-amber-500/20 hover:border-amber-500/50 rounded-xl transition-colors"
        >
          <span className="text-xs text-amber-400 flex items-center gap-1.5"><AlertTriangle size={12} /> Weakest route</span>
          <span className="block text-sm text-gray-200 mt-1">{v.weakest_route.origin} → {v.weakest_route.destination}</span>
          <span className="block text-xs text-gray-400">{v.weakest_route.on_time_rate}% on time, {v.weakest_route.late} of {v.weakest_route.legs} legs late</span>
        </button>
      )}
    </article>
  );
}
