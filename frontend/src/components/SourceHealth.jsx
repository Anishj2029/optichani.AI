import { useApi } from "../services/useApi";
import { count, fromNow } from "../services/words";

const REFRESH_MS = 5000;

const ABOUT = {
  "open-meteo": ["Open-Meteo weather", "Wind, rain, snow and visibility along the route"],
  "open-meteo-marine": ["Open-Meteo sea", "Waves and swell for sea legs"],
  osrm: ["OSRM", "The normal driving time of road legs"],
  "nager-date": ["Nager.Date", "Public holidays in most countries"],
  "official-holidays": ["Official holiday lists", "Holidays that Nager.Date does not have. Stored in the app"],
};

const STATE = {
  working:     ["Working", "text-emerald-400", "bg-emerald-500"],
  catching_up: ["Catching up", "text-amber-400", "bg-amber-500"],
  testing:     ["Trying again", "text-amber-400", "bg-amber-500"],
  blocked:     ["Blocked", "text-rose-400", "bg-rose-500"],
  unused:      ["Idle", "text-gray-400", "bg-gray-500"],
};

function stateOf(s) {
  if (s.state !== "working") return s.state;
  if (s.waiting > 0) return "catching_up";
  return s.answered_at || s.failures_in_a_row ? "working" : "unused";
}

function explain(s, state) {
  if (state === "blocked") {
    const isDue = new Date(s.next_test_at) <= Date.now();
    return `Left alone after ${count(s.failures_in_a_row, "failure")} (${s.problem}). Next try ${isDue ? "when something is needed" : fromNow(s.next_test_at)}.`;
  }
  if (state === "testing") return "One test call is on its way.";
  if (state === "unused") return "Not asked since the server started.";
  const last = s.answered_at ? `Last answer ${fromNow(s.answered_at)}.` : "";
  return s.problem ? `${last} The last call failed (${s.problem}).` : last;
}

export default function SourceHealth() {
  const { data: sources, error } = useApi("/api/pipeline/sources", { everyMs: REFRESH_MS });

  return (
    <div className="max-w-5xl mx-auto pb-12 text-white">
      <div className="mb-8 border-b border-gray-800 pb-5">
        <h1 className="text-2xl font-bold tracking-tight">Data Sources</h1>
        <p className="text-gray-400 text-sm mt-1">
          Where the facts about weather, sea, roads and holidays come from. When one fails, the app carries on and fetches the missing facts later.
        </p>
      </div>
      {error && <p role="alert" className="text-sm text-rose-400 mb-4">Could not reach the backend. Trying again...</p>}
      {!sources && !error && <p className="text-sm text-gray-400">Loading...</p>}
      <ul className="space-y-3">
        {sources?.map((s) => {
          const [name, purpose] = ABOUT[s.name] ?? [s.name, s.kind.replaceAll("_", " ")];
          const state = stateOf(s);
          const [label, text, dot] = STATE[state];
          return (
            <li key={s.name} className="grid grid-cols-[1fr_9rem_7rem_7rem] items-center gap-4 rounded-xl border border-gray-800 bg-gray-900/50 p-5">
              <div>
                <p className="font-medium">
                  {name}
                  {s.reliability === "recorded" && <span className="ml-2 text-xs text-amber-400">recorded answers, not live</span>}
                </p>
                <p className="text-sm text-gray-400">{purpose}</p>
                <p className="text-sm text-gray-500 mt-1">{explain(s, state)}</p>
              </div>
              <span className={`flex items-center gap-2 text-sm font-medium ${text}`}>
                <span className={`w-2.5 h-2.5 rounded-full ${dot}`} /> {label}
              </span>
              <span className="text-sm text-gray-400"><strong className="block text-lg text-white tabular-nums">{s.stored}</strong>facts stored</span>
              <span className="text-sm text-gray-400"><strong className={`block text-lg tabular-nums ${s.waiting ? "text-amber-400" : "text-white"}`}>{s.waiting}</strong>still missing</span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
