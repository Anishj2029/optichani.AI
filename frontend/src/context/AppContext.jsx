import { createContext, useCallback, useContext, useEffect, useReducer, useRef, useState } from "react";
import { BACKEND_URL } from "../config";

const AppContext = createContext();

const RETRY_MS = 5000;

function reducer(state, action) {
  switch (action.type) {

    case "LOADED":
      return { ...state, ...action.payload, loadStatus: "ready" };

    case "LOAD_FAILED":
      return { ...state, loadStatus: "error" };

    // The server has already saved the event and updated the shipment, so both are taken as sent.
    case "EVENT": {
      const { event, shipment } = action.payload;
      const isNewDelay = event.delay_hours != null && !state.events.some((e) => e.id === event.id);
      return {
        ...state,
        shipments: state.shipments.map((s) => (s.id === shipment.id ? shipment : s)),
        events: isNewDelay ? [event, ...state.events] : state.events,
      };
    }

    case "SET_BLAME": {
      const { vendor_fault, vendor_id } = action.payload;
      return {
        ...state,
        blameReports: { ...state.blameReports, [action.payload.leg_id]: action.payload },
        vendors: state.vendors.map((v) => {
          if (v.id !== vendor_id) return v;
          const newRate = vendor_fault ? Math.max(0, v.on_time_rate - 4) : v.on_time_rate;
          const updatedMonthly = v.monthly_performance.map((m, i) =>
            i === v.monthly_performance.length - 1 ? { ...m, on_time_rate: newRate } : m
          );
          return {
            ...v,
            on_time_rate: newRate,
            blame_score: vendor_fault ? Math.min(100, v.blame_score + 12) : v.blame_score,
            monthly_performance: updatedMonthly,
            incidents: vendor_fault
              ? [{ id: `INC-LIVE-${Date.now()}`, date: new Date().toISOString().split("T")[0], shipment_id: action.payload.shipment_id, leg: action.payload.leg_id, delay_hours: action.payload.delay_hours, reason: action.payload.reason, vendor_fault: true, resolved: false }, ...v.incidents]
              : v.incidents,
          };
        }),
      };
    }

    case "RESET":
      return { ...state, events: [], blameReports: {} };

    default:
      return state;
  }
}

const initialState = {
  shipments: [],
  vendors: [],
  events: [],
  blameReports: {},
  loadStatus: "loading", // loading | ready | error
};

async function getJson(path) {
  const res = await fetch(`${BACKEND_URL}${path}`);
  if (!res.ok) throw new Error(`${path} answered ${res.status}`);
  return res.json();
}

export function AppProvider({ children }) {
  const [state, dispatch] = useReducer(reducer, initialState);
  const [sseStatus, setSseStatus] = useState("connecting"); // connecting | live | error

  // An event that arrives while data is loading may be missing from that data, so a call
  // made during a load runs it once more afterwards.
  const loading = useRef(false);
  const loadAgain = useRef(false);

  const reload = useCallback(async () => {
    if (loading.current) {
      loadAgain.current = true;
      return;
    }
    loading.current = true;
    do {
      loadAgain.current = false;
      try {
        const [shipments, vendors, events] = await Promise.all([
          getJson("/api/shipments"),
          getJson("/api/vendors"),
          getJson("/api/events?kind=delay"),
        ]);
        dispatch({ type: "LOADED", payload: { shipments, vendors, events } });
      } catch (err) {
        console.error("Could not load the dashboard:", err);
        dispatch({ type: "LOAD_FAILED" });
      }
    } while (loadAgain.current);
    loading.current = false;
  }, []);

  useEffect(() => {
    reload();

    const es = new EventSource(`${BACKEND_URL}/events`);

    // Also runs after a reconnect, to pick up whatever was missed.
    es.onopen = () => {
      setSseStatus("live");
      reload();
    };

    es.onmessage = (e) => {
      const msg = JSON.parse(e.data);
      if (msg.type === "reset") {
        dispatch({ type: "RESET" });
        reload();
      } else if (msg.event && msg.shipment) {
        dispatch({ type: "EVENT", payload: msg });
        if (loading.current) reload();
      }
    };

    es.onerror = () => {
      console.warn("SSE connection lost — retrying...");
      setSseStatus("error");
    };
    return () => es.close();
  }, [reload]);

  // The live connection can be fine while the database is down, so a failed load retries by itself.
  useEffect(() => {
    if (state.loadStatus !== "error") return;
    const retry = setInterval(reload, RETRY_MS);
    return () => clearInterval(retry);
  }, [state.loadStatus, reload]);

  return <AppContext.Provider value={{ state, dispatch, sseStatus, reload }}>{children}</AppContext.Provider>;
}

export const useApp = () => useContext(AppContext);
