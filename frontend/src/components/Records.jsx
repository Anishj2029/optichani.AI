import { useState } from "react";
import { useApi } from "../services/useApi";
import { count, dateTime, valueInWords } from "../services/words";

const KIND = { carrier_report: "Carrier's report", weather: "Weather", sea_state: "Sea", route: "Route", holiday: "Holiday" };
const MOST = 200; // as many as the API gives at once

// The stored facts behind a statement, shown when asked for
export default function Records({ ids }) {
  const [isOpen, setIsOpen] = useState(false);
  if (!ids?.length) return null;
  return (
    <div className="mt-1">
      <button onClick={() => setIsOpen(!isOpen)} aria-expanded={isOpen} className="text-xs text-blue-400 hover:text-blue-300">
        {isOpen ? "Hide" : "Show"} {count(ids.length, "record")}
      </button>
      {isOpen && <RecordList ids={ids.slice(0, MOST)} />}
    </div>
  );
}

function RecordList({ ids }) {
  const { data, error } = useApi(`/api/evidence?limit=${MOST}&ids=${ids.join(",")}`);
  if (!data) return <p className="text-xs text-gray-500 mt-1">{error ? "Could not load the records. Trying again..." : "Loading..."}</p>;
  return (
    <ul className="mt-2 space-y-2 border-l border-gray-800 pl-3">
      {data.map((r) => (
        <li key={r.id} className="text-xs text-gray-400">
          <span className="text-gray-300">{KIND[r.kind] ?? r.kind}</span> from {r.source}, for {dateTime(r.observed_for.time)}
          <span className="block text-gray-500">{r.status === "ok" ? valueInWords(r.value) : r.problem ?? "Waiting for an answer"}</span>
        </li>
      ))}
    </ul>
  );
}
