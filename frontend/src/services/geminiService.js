import { api } from "./api";

export const runBlameTrace = ({ shipment, leg, vendors }) =>
  api(`/api/analyze/shipments/${shipment.id}/analyze`, { method: "POST", body: { shipment, leg, vendors } });

export const runVendorAnalysis = (vendors) => api("/api/analyze/vendors", { method: "POST", body: { vendors } });
