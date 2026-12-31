import Records from "./Records";

const LEVEL = {
  low:    { label: "Low",    text: "text-emerald-400", bar: "bg-emerald-500" },
  medium: { label: "Medium", text: "text-amber-400",   bar: "bg-amber-500" },
  high:   { label: "High",   text: "text-rose-400",    bar: "bg-rose-500" },
};

export function RiskBadge({ risk }) {
  const level = LEVEL[risk?.level];
  return (
    <div className="flex flex-col" title={level ? `Risk ${risk.score} of 100` : "Too little is known to score the risk"}>
      <span className={`text-sm font-semibold ${level ? level.text : "text-gray-500"}`}>{level ? risk.score : "–"}</span>
      <span className="text-xs text-gray-500">{level ? `${level.label} risk` : "No score"}</span>
    </div>
  );
}

// The factors behind the score, so that anyone can see why it is what it is
export function RiskDetails({ risk }) {
  if (!risk) return null;
  const level = LEVEL[risk.level];
  const missing = 100 - risk.weight_known;
  return (
    <section className="mb-8" aria-label="Risk score">
      <div className="text-sm font-semibold text-gray-400 mb-1 uppercase tracking-wider">Risk score</div>
      <p className="text-sm text-gray-400 mb-4">
        {level ? (
          <><strong className={level.text}>{risk.score} of 100</strong>, judged on {risk.leg_id}.</>
        ) : (
          "Too little is known for a score yet."
        )}
        {level && missing > 0 && ` The unknown factors are left out, so the others count for more.`}
        {risk.delivery_delay_hours > 0 && ` Delivery is expected ${risk.delivery_delay_hours} hours late.`}
      </p>
      <ul className="space-y-3">
        {risk.factors.map((f) => (
          <li key={f.name} className="grid grid-cols-[11rem_7rem_3.5rem_1fr] items-center gap-4 text-sm">
            <span className="text-gray-300">{f.label}</span>
            <span className="h-1.5 rounded bg-gray-800 overflow-hidden" aria-hidden="true">
              <span className={`block h-full ${level?.bar ?? "bg-gray-600"}`} style={{ width: `${Math.min(100, (100 * (f.points ?? 0)) / fullPoints(f, risk))}%` }} />
            </span>
            <span className={`tabular-nums ${f.points === null ? "text-gray-600" : "text-gray-300"}`}>
              {f.points === null ? "?" : `+${Math.round(f.points)}`}
            </span>
            <span className="text-gray-500">{f.why}<Records ids={f.evidence_ids} /></span>
          </li>
        ))}
      </ul>
    </section>
  );
}

// What a factor could add at most, given the factors that are missing
const fullPoints = (factor, risk) => (risk.level ? (100 * factor.weight) / risk.weight_known : factor.weight);
