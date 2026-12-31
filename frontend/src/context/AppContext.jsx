import { createContext, useCallback, useContext, useEffect, useReducer, useRef, useState } from "react";
import { BACKEND_URL } from "../config";
import { api } from "../services/api";

const AppContext = createContext();

const RETRY_MS = 5000;
const RECONNECT_MS = 3000;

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

    // A new risk score or status, worked out by the server
    case "SHIPMENT":
      return { ...state, shipments: state.shipments.map((s) => (s.id === action.payload.id ? action.payload : s)) };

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

// Wraps the signed-in part of the app, so it starts at login and is discarded at logout.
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
          api("/api/shipments"),
          api("/api/vendors"),
          api("/api/events?kind=delay"),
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
  }, [reload]);

  // Each connection needs a new ticket, so the browser's own reconnecting cannot be used:
  // it would send the old one again.
  useEffect(() => {
    let source;
    let retry;
    let stopped = false;

    const reconnectLater = () => {
      console.warn("Live connection lost — retrying...");
      setSseStatus("error");
      retry = setTimeout(connect, RECONNECT_MS);
    };

    const connect = async () => {
      let ticket;
      try {
        ({ ticket } = await api("/api/auth/stream-ticket", { method: "POST" }));
      } catch {
        if (!stopped) reconnectLater();
        return;
      }
      if (stopped) return;

      source = new EventSource(`${BACKEND_URL}/events?ticket=${ticket}`);

      // Also runs after a reconnect, to pick up whatever was missed.
      source.onopen = () => {
        setSseStatus("live");
        reload();
      };

      source.onmessage = (e) => {
        const msg = JSON.parse(e.data);
        if (msg.type === "reset") {
          dispatch({ type: "RESET" });
          reload();
        } else if (msg.event && msg.shipment) {
          dispatch({ type: "EVENT", payload: msg });
          if (loading.current) reload();
        } else if (msg.type === "risk") {
          dispatch({ type: "SHIPMENT", payload: msg.shipment });
          if (loading.current) reload();
        }
      };

      source.onerror = () => {
        source.close();
        reconnectLater();
      };
    };

    connect();
    return () => {
      stopped = true;
      clearTimeout(retry);
      source?.close();
    };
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
