import { api } from "./api";

export const runBlameTrace = (shipmentId, legId) =>
  api(`/api/analyze/shipments/${shipmentId}/analyze`, { method: "POST", body: { leg_id: legId } });

export const runVendorAnalysis = () => api("/api/analyze/vendors", { method: "POST" });
