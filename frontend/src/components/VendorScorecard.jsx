import { useState } from "react";
import { useApp } from "../context/AppContext";
import { useApi } from "../services/useApi";
import { count } from "../services/words";
import VendorCard from "./VendorCard";
import VendorRecords from "./VendorRecords";

const PERIODS = [["30", "30 days"], ["90", "3 months"], ["180", "6 months"]];
const MODES = [["", "All"], ["road", "Road"], ["sea", "Sea"], ["air", "Air"]];

function Choice({ label, options, value, onChange }) {
  return (
    <div role="group" aria-label={label} className="flex rounded-lg border border-gray-800 overflow-hidden">
      {options.map(([key, text]) => (
        <button
          key={key}
          aria-pressed={value === key}
          onClick={() => onChange(key)}
          className={`px-3 py-1.5 text-sm transition-colors ${value === key ? "bg-blue-600 text-white" : "text-gray-400 hover:text-white"}`}
        >
          {text}
        </button>
      ))}
    </div>
  );
}

const sum = (vendors, field) => vendors.reduce((total, v) => total + v[field], 0);

export default function VendorScorecard() {
  const { state } = useApp();
  const [days, setDays] = useState("180");
  const [type, setType] = useState("");
  const [opened, setOpened] = useState(null); // { title, vendorId, filter }

  // The server counts the scores. They can only change when one of these does.
  const version = state.shipments.flatMap((s) => s.legs.map((l) => [l.leg_id, l.status, l.delay_hours, l.cause?.name].join())).join(";");
  const scope = { days, ...(type && { type }) };
  const { data: vendors, error, isCurrent } = useApi(`/api/vendors?${new URLSearchParams(scope)}`, { version });

  const legs = vendors && sum(vendors, "legs");
  const late = vendors && sum(vendors, "late");
  const samples = vendors && sum(vendors, "sample_legs");

  return (
    <div className="max-w-6xl mx-auto pb-12 text-white">
      <div className="flex flex-wrap gap-4 justify-between items-end mb-8 border-b border-gray-800 pb-5">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Vendor Scorecards</h1>
          <p className="text-gray-400 text-sm mt-1">
            {vendors && `${count(vendors.length, "vendor")}, ${count(legs, "leg")}, ${late} late. `}
            Click a number to see the deliveries behind it.
          </p>
          {samples > 0 && <p className="text-gray-500 text-sm">{samples} of these legs are made-up sample records.</p>}
        </div>
        <div className="flex gap-3">
          <Choice label="Period" options={PERIODS} value={days} onChange={setDays} />
          <Choice label="Transport" options={MODES} value={type} onChange={setType} />
        </div>
      </div>

      {error && <p role="alert" className="text-sm text-rose-400 mb-4">Could not load the scores. Trying again...</p>}
      {!vendors && !error && <p className="text-sm text-gray-400">Loading...</p>}
      {vendors && (
        <div className={`grid grid-cols-1 lg:grid-cols-2 xl:grid-cols-3 gap-6 transition-opacity ${isCurrent ? "" : "opacity-50"}`}>
          {vendors.map((v) => (
            <VendorCard key={v.id} vendor={v} onOpen={(title, filter) => setOpened({ title, vendorId: v.id, filter: { ...scope, ...filter } })} />
          ))}
        </div>
      )}
      {opened && <VendorRecords {...opened} onClose={() => setOpened(null)} />}
    </div>
  );
}
