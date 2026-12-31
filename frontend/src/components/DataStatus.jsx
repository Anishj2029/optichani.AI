import { useApp } from "../context/AppContext";
import { Loader2, AlertTriangle, Package, RefreshCw } from "lucide-react";

// Shown in place of a page while there is nothing to put on it.
export default function DataStatus() {
  const { state, reload } = useApp();

  if (state.loadStatus === "loading") {
    return (
      <div className="flex items-center justify-center gap-3 py-24 text-gray-400">
        <Loader2 size={18} className="animate-spin" /> Loading shipments...
      </div>
    );
  }

  const failed = state.loadStatus === "error";
  const Icon = failed ? AlertTriangle : Package;

  return (
    <div className="flex flex-col items-center text-center gap-3 py-24 text-white">
      <Icon size={28} className={failed ? "text-rose-400" : "text-gray-500"} />
      <h1 className="text-lg font-semibold">{failed ? "Could not load your shipments" : "No shipments yet"}</h1>
      <p className="text-sm text-gray-400">
        {failed ? (
          "Check that the backend and MongoDB are running. This page keeps trying."
        ) : (
          <>
            To load the sample data, run <code className="text-gray-200">npm run seed</code> in the backend folder.
          </>
        )}
      </p>
      <button
        onClick={reload}
        className="mt-2 flex items-center gap-2 bg-blue-600 hover:bg-blue-500 px-4 py-2 rounded-lg text-sm font-medium transition-colors"
      >
        <RefreshCw size={14} /> {failed ? "Try again" : "Refresh"}
      </button>
    </div>
  );
}
