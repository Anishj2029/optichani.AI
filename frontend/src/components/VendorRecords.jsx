import { useState } from "react";
import { useApi } from "../services/useApi";
import { CAUSE_LABEL, count, day } from "../services/words";
import SidePanel from "./SidePanel";

const PAGE = 50;

// The deliveries behind one number of a scorecard
export default function VendorRecords({ title, vendorId, filter, onClose }) {
  const [page, setPage] = useState(0);
  const query = new URLSearchParams({ ...filter, limit: PAGE, skip: page * PAGE });
  const { data, error, isCurrent } = useApi(`/api/vendors/${encodeURIComponent(vendorId)}/legs?${query}`);
  const pages = data ? Math.ceil(data.total / PAGE) : 0;

  return (
    <SidePanel title={title} subtitle={data && count(data.total, "leg")} onClose={onClose}>
      {!data && <p className="text-sm text-gray-400">{error ? "Could not load the records. Trying again..." : "Loading..."}</p>}
      {data && (
        <table className={`w-full text-sm text-left ${isCurrent ? "" : "opacity-50"}`}>
          <thead className="text-xs text-gray-500">
            <tr><th className="pb-2 pr-3 font-medium">Leg</th><th className="pb-2 pr-3 font-medium">Arrived</th><th className="pb-2 pr-3 font-medium">Late by</th><th className="pb-2 font-medium">Cause</th></tr>
          </thead>
          <tbody>
            {data.legs.map((l) => (
              <tr key={l.id} className="border-t border-gray-800 align-top">
                <td className="py-2 pr-3">
                  <span className="text-gray-200">{l.origin} → {l.destination}</span>
                  <span className="block text-xs text-gray-500">{l.id}, {l.type}{l.is_sample && ", sample record"}</span>
                </td>
                <td className="py-2 pr-3 text-gray-400 whitespace-nowrap">{l.arrived_at ? day(l.arrived_at) : "On its way"}</td>
                <td className={`py-2 pr-3 whitespace-nowrap ${l.delay_hours >= 1 ? "text-rose-400" : "text-gray-500"}`}>{l.delay_hours > 0 ? `${l.delay_hours} h` : "On time"}</td>
                <td className="py-2 text-gray-400">{l.delay_hours >= 1 ? CAUSE_LABEL[l.cause ?? "unknown"] : ""}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {pages > 1 && (
        <div className="flex items-center justify-between mt-5 text-sm text-gray-400">
          <button disabled={page === 0} onClick={() => setPage(page - 1)} className="hover:text-white disabled:opacity-30">Newer</button>
          <span>Page {page + 1} of {pages}</span>
          <button disabled={page + 1 >= pages} onClick={() => setPage(page + 1)} className="hover:text-white disabled:opacity-30">Older</button>
        </div>
      )}
    </SidePanel>
  );
}
